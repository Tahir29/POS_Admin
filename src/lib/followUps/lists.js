// src/lib/followUps/lists.js
//
// Head-office follow-up lists (see sources.js for who goes on one, status.js for how each item stands).
//
//   hqFollowUpLists  { _id, title, reason, params, note, dueDate, status: 'active'|'closed', storeIds, itemCount,
//                      createdAt, createdBy, closedAt?, closedBy? }
//   hqFollowUpItems  { _id, listId, companyId, mobileKey, customerName, partyId, customerId, reasonText, value,
//                      activityAt, sentAt }
//
// lucira-pos shows a store the items of every ACTIVE list for that store (its lib/mongo/hqFollowUps.js) and
// only ever reads these two collections. Items are never edited after sending: their progress comes from the
// POS's call logs and bills, so the admin and every POS terminal always agree without anything to sync.

import { ObjectId } from 'mongodb';
import { COLLECTIONS } from '../mongo';
import { LIVE_PURCHASES } from '../live';
import { COUNTED, billTime } from '../sales';
import { getStores, headOfficeId } from '../stores';
import { mobileKey } from '../format';
import { REASONS, buildCandidates } from './sources';
import { CONVERT_DAYS, followUpStatus } from './status';

export class FollowUpInputError extends Error {}

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_MS = 330 * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTE = 1000;
const MAX_TITLE = 120;

const istMidnight = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - IST_MS);
const toObjectId = (id) => (ObjectId.isValid(id) && String(new ObjectId(id)) === String(id) ? new ObjectId(id) : null);

/** Validates the list parameters; throws FollowUpInputError. */
export async function parseParams(db, input) {
  const reason = String(input?.reason ?? '');
  if (!REASONS[reason]) throw new FollowUpInputError('Pick a reason for the list.');
  let from = null;
  let to = null;
  if (reason !== 'lapsed') {
    if (!DAY_RE.test(input?.from ?? '') || !DAY_RE.test(input?.to ?? '')) throw new FollowUpInputError('Pick the dates.');
    from = istMidnight(input.from);
    to = new Date(istMidnight(input.to).getTime() + DAY_MS);
    if (!(from < to)) throw new FollowUpInputError('The start date must be before the end date.');
    if (to - from > 92 * DAY_MS) throw new FollowUpInputError('Pick at most three months.');
  }
  const lapsedDays = Number(input?.lapsedDays ?? 90);
  if (reason === 'lapsed' && (!Number.isInteger(lapsedDays) || lapsedDays < 30 || lapsedDays > 720)) {
    throw new FollowUpInputError('Lapsed days must be between 30 and 720.');
  }
  const stores = await getStores(db);
  let storeIds = null;
  if (Array.isArray(input?.storeIds) && input.storeIds.length) {
    const known = new Set(stores.map((s) => s.companyId));
    storeIds = [...new Set(input.storeIds.map(Number))];
    if (!storeIds.every((id) => known.has(id))) throw new FollowUpInputError('One of the picked stores no longer exists — reload.');
  }
  // "All stores" means the shops: Head Office's own customers only go on a list when it is picked by name.
  const skipStoreId = storeIds ? null : headOfficeId(stores);
  return { reason, from, to, lapsedDays, storeIds, skipStoreId, fromDay: input?.from ?? null, toDay: input?.to ?? null };
}

/** Preview: the rows a list would get now, store counts and why others were left out. */
export async function previewList(db, input) {
  const params = await parseParams(db, input);
  const { rows, unassigned, excluded, truncated } = await buildCandidates(db, params);
  const names = new Map((await getStores(db)).map((s) => [s.companyId, s.name]));
  const perStore = {};
  for (const r of rows) perStore[r.companyId] = (perStore[r.companyId] ?? 0) + 1;
  const label = (r) => ({ ...r, store: r.companyId != null ? names.get(r.companyId) ?? `Store #${r.companyId}` : null });
  return {
    rows: rows.map(label),
    unassigned: unassigned.map(label),
    excluded,
    truncated,
    perStore: Object.entries(perStore).map(([id, n]) => ({ companyId: Number(id), store: names.get(Number(id)) ?? `Store #${id}`, count: n })).sort((a, b) => b.count - a.count),
  };
}

/**
 * Creates and sends a list. The rows are worked out again on the server (never taken from the browser);
 * `excludeKeys` drops numbers head office unticked, `assignUnassignedTo` gives rows with no known store a store.
 */
export async function createList(db, input, username) {
  const params = await parseParams(db, input);
  const title = String(input?.title ?? '').trim().slice(0, MAX_TITLE) || REASONS[params.reason];
  const note = String(input?.note ?? '').replace(/\r\n/g, '\n').trim();
  if (note.length > MAX_NOTE) throw new FollowUpInputError(`Keep the note under ${MAX_NOTE} characters.`);
  if (!DAY_RE.test(input?.dueDate ?? '')) throw new FollowUpInputError('Pick a due date.');
  const dueDate = new Date(istMidnight(input.dueDate).getTime() + DAY_MS - 1); // end of that IST day
  if (dueDate.getTime() < Date.now()) throw new FollowUpInputError('The due date has passed.');

  const exclude = new Set(Array.isArray(input?.excludeKeys) ? input.excludeKeys.map(String) : []);
  const assignTo = input?.assignUnassignedTo == null || input.assignUnassignedTo === '' ? null : Number(input.assignUnassignedTo);
  if (assignTo != null) {
    const known = new Set((await getStores(db)).map((s) => s.companyId));
    if (!known.has(assignTo)) throw new FollowUpInputError('Pick a store for customers with no store.');
  }

  const { rows, unassigned } = await buildCandidates(db, params);
  const chosen = [
    ...rows,
    ...(assignTo != null ? unassigned.map((r) => ({ ...r, companyId: assignTo })) : []),
  ].filter((r) => !exclude.has(r.mobileKey));
  if (!chosen.length) throw new FollowUpInputError('No customers left to send — widen the dates or stores.');

  const now = new Date();
  const listId = new ObjectId();
  const storeIds = [...new Set(chosen.map((r) => r.companyId))].sort((a, b) => a - b);
  // The POS looks items up by list and store on every follow-ups view; idempotent if it exists.
  await db.collection(COLLECTIONS.HQ_ITEMS).createIndex({ listId: 1, companyId: 1 })
    .catch((err) => console.error('[followUps] index', err?.message));
  await db.collection(COLLECTIONS.HQ_ITEMS).insertMany(
    chosen.map((r) => ({ _id: new ObjectId(), listId, ...r, sentAt: now })),
    { ordered: false },
  );
  await db.collection(COLLECTIONS.HQ_LISTS).insertOne({
    _id: listId, title, reason: params.reason,
    params: { from: params.fromDay, to: params.toDay, lapsedDays: params.reason === 'lapsed' ? params.lapsedDays : null, storeIds: params.storeIds },
    note, dueDate, status: 'active', storeIds, itemCount: chosen.length,
    createdAt: now, createdBy: username,
  });
  return { id: String(listId), itemCount: chosen.length, storeCount: storeIds.length };
}

export async function setListStatus(db, id, status, username) {
  const _id = toObjectId(id);
  if (!_id || !['active', 'closed'].includes(status)) return false;
  const res = await db.collection(COLLECTIONS.HQ_LISTS).updateOne(
    { _id },
    status === 'closed'
      ? { $set: { status, closedAt: new Date(), closedBy: username } }
      : { $set: { status }, $unset: { closedAt: '', closedBy: '' } },
  );
  return res.matchedCount === 1;
}

/** Status of every item of these lists, from call logs (item's store, same mobile) and bills (any store). */
async function itemStatuses(db, items) {
  if (!items.length) return [];
  const keys = [...new Set(items.map((i) => i.mobileKey))];
  const since = new Date(Math.min(...items.map((i) => new Date(i.sentAt).getTime())));
  const [calls, bills] = await Promise.all([
    db.collection(COLLECTIONS.BUYER_CALLS)
      .find({ environment: 'LIVE', mobileKey: { $in: keys }, createdAt: { $gte: since } },
        { projection: { companyId: 1, mobileKey: 1, outcome: 1, createdAt: 1, followUpAt: 1, visitAt: 1, jcName: 1 } })
      .sort({ createdAt: 1 })
      .toArray(),
    db.collection(COLLECTIONS.BUYER_PURCHASES)
      .find({ ...LIVE_PURCHASES, ...COUNTED, documentType: { $in: ['invoice', 'order'] }, documentDate: { $gte: since } },
        { projection: { _id: 0, customerMobile: 1, documentDate: 1, createdAt: 1, totalAmount: 1 } })
      .toArray(),
  ]);
  const billsByKey = new Map();
  for (const b of bills) {
    const k = mobileKey(b.customerMobile);
    if (!k) continue;
    if (!billsByKey.has(k)) billsByKey.set(k, []);
    billsByKey.get(k).push({ at: billTime(b), amount: Number(b.totalAmount) || 0 });
  }
  for (const list of billsByKey.values()) list.sort((a, b) => a.at - b.at);

  const now = Date.now();
  return items.map((i) => {
    const sent = new Date(i.sentAt);
    const own = calls.filter((c) => c.mobileKey === i.mobileKey && c.companyId === i.companyId && new Date(c.createdAt) >= sent);
    return { item: i, callLog: own, ...followUpStatus(i, own, billsByKey.get(i.mobileKey) ?? [], now) };
  });
}

const emptyCounts = () => ({ sent: 0, called: 0, reached: 0, visits: 0, converted: 0, convertedAmount: 0, pending: 0, closed: 0 });
function tally(counts, s) {
  counts.sent += 1;
  if (s.calls) counts.called += 1;
  if (s.reached) counts.reached += 1;
  if (s.visitBooked) counts.visits += 1;
  if (s.status === 'converted') { counts.converted += 1; counts.convertedAmount += s.convertedAmount ?? 0; }
  if (s.status === 'to_call' || s.status === 'retry') counts.pending += 1;
  if (s.status === 'closed') counts.closed += 1;
  return counts;
}

/** Every list, newest first, with its totals. */
export async function listLists(db) {
  const lists = await db.collection(COLLECTIONS.HQ_LISTS).find({}).sort({ createdAt: -1 }).limit(100).toArray();
  const items = lists.length
    ? await db.collection(COLLECTIONS.HQ_ITEMS).find({ listId: { $in: lists.map((l) => l._id) } }).toArray()
    : [];
  const statuses = await itemStatuses(db, items);
  const totals = new Map(lists.map((l) => [String(l._id), emptyCounts()]));
  for (const s of statuses) tally(totals.get(String(s.item.listId)), s);
  const now = Date.now();
  return lists.map((l) => {
    const t = totals.get(String(l._id));
    return {
      id: String(l._id), title: l.title, reason: l.reason, reasonLabel: REASONS[l.reason] ?? l.reason, note: l.note,
      status: l.status, dueDate: l.dueDate, createdAt: l.createdAt, createdBy: l.createdBy, storeCount: l.storeIds?.length ?? 0,
      overdue: l.status === 'active' && t.pending > 0 && new Date(l.dueDate).getTime() < now - DAY_MS,
      ...t,
    };
  });
}

/** One list: totals per store and per JC, and every item with its status. */
export async function getList(db, id) {
  const _id = toObjectId(id);
  if (!_id) return null;
  const list = await db.collection(COLLECTIONS.HQ_LISTS).findOne({ _id });
  if (!list) return null;
  const [items, stores] = await Promise.all([
    db.collection(COLLECTIONS.HQ_ITEMS).find({ listId: _id }).toArray(),
    getStores(db),
  ]);
  const names = new Map(stores.map((s) => [s.companyId, s.name]));
  const statuses = await itemStatuses(db, items);

  const byStore = new Map();
  const byJc = new Map();
  for (const s of statuses) {
    const sid = s.item.companyId;
    if (!byStore.has(sid)) byStore.set(sid, emptyCounts());
    tally(byStore.get(sid), s);
    for (const c of s.callLog) {
      const jc = `${sid}|${c.jcName ?? 'Unknown'}`;
      if (!byJc.has(jc)) byJc.set(jc, { store: names.get(sid) ?? `Store #${sid}`, jc: c.jcName ?? 'Unknown', calls: 0, customers: new Set(), converted: 0 });
      const e = byJc.get(jc);
      e.calls += 1;
      e.customers.add(s.item.mobileKey);
    }
    if (s.status === 'converted' && s.calls) {
      const jc = `${sid}|${s.lastJc ?? 'Unknown'}`;
      if (byJc.has(jc)) byJc.get(jc).converted += 1;
    }
  }

  return {
    id: String(list._id), title: list.title, reason: list.reason, reasonLabel: REASONS[list.reason] ?? list.reason,
    note: list.note, status: list.status, dueDate: list.dueDate, params: list.params,
    createdAt: list.createdAt, createdBy: list.createdBy, closedAt: list.closedAt ?? null, closedBy: list.closedBy ?? null,
    convertDays: CONVERT_DAYS,
    totals: statuses.reduce(tally, emptyCounts()),
    stores: [...byStore].map(([sid, t]) => ({ companyId: sid, store: names.get(sid) ?? `Store #${sid}`, ...t })).sort((a, b) => b.sent - a.sent),
    jcs: [...byJc.values()].map((e) => ({ store: e.store, jc: e.jc, calls: e.calls, customers: e.customers.size, converted: e.converted }))
      .sort((a, b) => b.calls - a.calls),
    items: statuses.map((s) => ({
      id: String(s.item._id), store: names.get(s.item.companyId) ?? `Store #${s.item.companyId}`, companyId: s.item.companyId,
      customerName: s.item.customerName, mobileKey: s.item.mobileKey, reasonText: s.item.reasonText, value: s.item.value,
      status: s.status, detail: s.detail, calls: s.calls, lastCallAt: s.lastCallAt, lastJc: s.lastJc,
      convertedAmount: s.convertedAmount ?? null,
    })),
  };
}

export { REASONS };
