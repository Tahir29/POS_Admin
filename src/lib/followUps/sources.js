// src/lib/followUps/sources.js
//
// Who goes on a head-office follow-up list, from records the admin already reads (all Mongo; the LIVE customer
// check is the admin's own 10-minute cache). One row per mobile number; each row names the store that should
// call and a plain-language reason the store staff read before calling.
//
//   cart      carts left open (abandonedCarts_POS), carts cleared with no sale and items removed from a cart
//             (adminChangeLog) — activity in the date range
//   wishlist  wishlist items added in the date range
//   walkin    walk-ins in the date range (crmVisits_POS, LIVE)
//   lapsed    buyers whose last purchase was lapsedDays or more ago (date range not used)
//
// Left out, and counted so head office sees why: no usable mobile, bought since the activity, called in the
// last RECENT_CALL_DAYS days, last call said wrong number, already on an open list, outside the chosen stores.

import { COLLECTIONS } from '../mongo';
import { LIVE_PURCHASES } from '../live';
import { COUNTED, billTime } from '../sales';
import { getLiveCustomers, isLiveRecord } from '../liveCustomers';
import { mobileKey } from '../format';

export const REASONS = {
  cart: 'Cart left without buying',
  wishlist: 'Wishlist, no purchase',
  walkin: "Walked in, didn't buy",
  lapsed: 'Lapsed buyer',
};
export const EXCLUDED_LABELS = {
  noMobile: 'No usable mobile number',
  bought: 'Bought since',
  recentlyCalled: 'Called in the last 7 days',
  wrongNumber: 'Last call: wrong number',
  alreadyListed: 'Already on an open list',
  otherStore: 'Belongs to a store not picked',
  headOffice: 'Head Office customer (pick Head Office to include)',
  notLive: 'Test (UAT) record',
};

const RECENT_CALL_DAYS = 7;
const OPEN_LIST_DAYS = 45;
const LAPSED_MAX_DAYS = 730;
const MAX_ROWS = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_MS = 330 * 60 * 1000;

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const day = (d) => new Date(new Date(d).getTime() + IST_MS).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
// An Indian mobile, and not an obvious dummy such as 9999999999 or 9000000000 (7+ repeats of one digit).
const isMobile = (k) => !!k && /^[6-9]\d{9}$/.test(k) && !/(\d)\1{6,}/.test(k);
const names = (list, max = 3) => {
  const n = list.filter(Boolean);
  return n.slice(0, max).join(', ') + (n.length > max ? ` +${n.length - max} more` : '');
};

/** Every LIVE invoice/order that counts, grouped by mobile: [{ at, amount, companyId, customerId, customerName }] oldest first. */
async function purchasesByMobile(db, since) {
  const docs = await db.collection(COLLECTIONS.BUYER_PURCHASES)
    .find(
      { ...LIVE_PURCHASES, ...COUNTED, documentType: { $in: ['invoice', 'order'] }, ...(since && { documentDate: { $gte: since } }) },
      { projection: { _id: 0, customerMobile: 1, documentDate: 1, createdAt: 1, totalAmount: 1, companyId: 1, customerId: 1, customerName: 1 } },
    )
    .toArray();
  const byKey = new Map();
  for (const d of docs) {
    const key = mobileKey(d.customerMobile);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ at: billTime(d), amount: Number(d.totalAmount) || 0, companyId: d.companyId, customerId: d.customerId ?? null, customerName: d.customerName ?? null });
  }
  for (const list of byKey.values()) list.sort((a, b) => a.at - b.at);
  return byKey;
}

async function rawCandidates(db, reason, { from, to, lapsedDays }, live, purchases) {
  const out = [];
  const push = (r) => out.push(r);

  if (reason === 'cart') {
    const [carts, changes] = await Promise.all([
      db.collection(COLLECTIONS.ABANDONED_CARTS).find({ updatedAt: { $gte: from, $lt: to } }).toArray(),
      db.collection(COLLECTIONS.CHANGE_LOG).find({ kind: { $in: ['cart_cleared', 'cart_item_removed'] }, at: { $gte: from, $lt: to } }).toArray(),
    ]);
    for (const c of carts) {
      const items = c.items ?? [];
      const total = c.total ?? items.reduce((s, i) => s + (Number(i.unitPrice) || 0) * (Number(i.quantity) || 1), 0);
      push({
        key: c.mobileKey ?? mobileKey(c.customerMobile), live: isLiveRecord(live, c.party_id, c.customerMobile),
        customerName: c.customerName, partyId: c.party_id ?? null, companyId: c.company_id ?? null, at: c.updatedAt, value: total,
        text: `Cart still open since ${day(c.updatedAt)}: ${names(items.map((i) => i.itemName ?? i.itemCode))} (${inr(total)})`,
      });
    }
    for (const c of changes) {
      const cleared = c.kind === 'cart_cleared';
      push({
        key: c.mobile ?? mobileKey(c.customerMobile), live: isLiveRecord(live, c.partyId, c.customerMobile),
        customerName: c.customer, partyId: c.partyId ?? null, companyId: c.companyIds?.[0] ?? null, at: c.at, value: c.amount,
        text: cleared
          ? `Cart cleared without buying on ${day(c.at)}: ${String(c.detail ?? '').replace(/^\d+ items?: /, '')}${c.amount ? ` (${inr(c.amount)})` : ''}`
          : `Removed ${c.detail ?? 'an item'}${c.amount ? ` (${inr(c.amount)})` : ''} from cart on ${day(c.at)}`,
      });
    }
  } else if (reason === 'wishlist') {
    const lists = await db.collection(COLLECTIONS.WISHLIST).find({ updatedAt: { $gte: from } }).toArray();
    for (const w of lists) {
      const added = (w.items ?? []).filter((i) => i.addedAt && new Date(i.addedAt) >= from && new Date(i.addedAt) < to);
      if (!added.length) continue;
      const first = added.reduce((m, i) => (new Date(i.addedAt) < m ? new Date(i.addedAt) : m), new Date(added[0].addedAt));
      push({
        key: w.mobileKey ?? mobileKey(w.customerMobile), live: isLiveRecord(live, w.party_id, w.customerMobile),
        customerName: w.customerName, partyId: w.party_id ?? null, companyId: null, at: first, value: null,
        text: `Wishlisted ${names(added.map((i) => i.item_name ?? i.item_code))} on ${day(first)}`,
      });
    }
  } else if (reason === 'walkin') {
    const fromDay = new Date(from.getTime() + IST_MS).toISOString().slice(0, 10);
    const toDay = new Date(to.getTime() - 1 + IST_MS).toISOString().slice(0, 10);
    const visits = await db.collection(COLLECTIONS.CRM_VISITS)
      .find({ environment: 'LIVE', day: { $gte: fromDay, $lte: toDay }, mobile: { $exists: true } }, { projection: { mobile: 1, companyId: 1, 'row.date': 1, 'row.customer_name': 1 } })
      .toArray();
    for (const v of visits) {
      const at = v.row?.date ? new Date(v.row.date) : null;
      if (!at || at < from || at >= to) continue;
      push({
        key: mobileKey(v.mobile), live: true, customerName: v.row?.customer_name?.trim() || null, partyId: null,
        companyId: v.companyId ?? null, at, value: null, text: `Walked in on ${day(at)} and didn't buy`,
      });
    }
  } else if (reason === 'lapsed') {
    const now = Date.now();
    for (const [key, bills] of purchases) {
      const last = bills.at(-1);
      const age = now - last.at.getTime();
      if (age < lapsedDays * DAY_MS || age > LAPSED_MAX_DAYS * DAY_MS) continue;
      const spent = bills.reduce((s, b) => s + b.amount, 0);
      push({
        key, live: true, customerName: last.customerName, partyId: null, customerId: last.customerId, companyId: last.companyId,
        at: last.at, value: spent, lapsed: true,
        text: `Last bought ${day(last.at)} (${Math.floor(age / DAY_MS)} days ago); ${bills.length} bill${bills.length === 1 ? '' : 's'}, ${inr(spent)} in total`,
      });
    }
  }
  return out;
}

/**
 * Builds the rows for a new list.
 * @param {{ reason: string, from: Date, to: Date, lapsedDays: number, storeIds: number[]|null, skipStoreId?: number|null }} params
 * @returns {Promise<{ rows: object[], excluded: Record<string, number>, unassigned: object[], truncated: boolean }>}
 */
export async function buildCandidates(db, params) {
  const live = await getLiveCustomers(); // throws if OrnaVerse can't be checked — the route reports it
  const purchases = await purchasesByMobile(db, params.reason === 'lapsed' ? null : new Date(params.from.getTime() - DAY_MS));
  const raw = await rawCandidates(db, params.reason, params, live, purchases);

  const excluded = Object.fromEntries(Object.keys(EXCLUDED_LABELS).map((k) => [k, 0]));
  const skip = (why) => { excluded[why] += 1; };

  // One row per mobile: the most recent activity leads; up to three reasons are kept.
  const byKey = new Map();
  for (const r of raw) {
    if (!r.live) { skip('notLive'); continue; }
    if (!isMobile(r.key)) { skip('noMobile'); continue; }
    const prev = byKey.get(r.key);
    if (!prev) { byKey.set(r.key, { ...r, texts: [r.text] }); continue; }
    const lead = new Date(r.at) > new Date(prev.at) ? r : prev;
    byKey.set(r.key, {
      ...lead,
      companyId: lead.companyId ?? prev.companyId ?? r.companyId,
      value: Math.max(Number(prev.value) || 0, Number(r.value) || 0) || null,
      texts: [...new Set([lead.text, ...prev.texts, r.text])].slice(0, 3),
    });
  }

  const keys = [...byKey.keys()];
  const since = new Date(Date.now() - RECENT_CALL_DAYS * DAY_MS);
  const [calls, openLists] = await Promise.all([
    db.collection(COLLECTIONS.BUYER_CALLS)
      .find({ environment: 'LIVE', mobileKey: { $in: keys } }, { projection: { mobileKey: 1, outcome: 1, createdAt: 1 } })
      .sort({ createdAt: 1 })
      .toArray(),
    db.collection(COLLECTIONS.HQ_LISTS)
      .find({ status: 'active', createdAt: { $gte: new Date(Date.now() - OPEN_LIST_DAYS * DAY_MS) } }, { projection: { _id: 1 } })
      .toArray(),
  ]);
  const lastCall = new Map();
  for (const c of calls) lastCall.set(c.mobileKey, c);
  const listed = new Set(openLists.length
    ? (await db.collection(COLLECTIONS.HQ_ITEMS).find({ listId: { $in: openLists.map((l) => l._id) } }, { projection: { mobileKey: 1 } }).toArray()).map((i) => i.mobileKey)
    : []);

  // Stores for rows that have none (wishlists, some cart removals): the customer's latest walk-in, else latest bill.
  const needStore = [...byKey.values()].filter((r) => r.companyId == null);
  const visitStore = new Map();
  if (needStore.length) {
    const visits = await db.collection(COLLECTIONS.CRM_VISITS)
      .find({ environment: 'LIVE', mobile: { $exists: true } }, { projection: { mobile: 1, companyId: 1, day: 1 } })
      .toArray();
    for (const v of visits) {
      const k = mobileKey(v.mobile);
      if (k && (!visitStore.has(k) || visitStore.get(k).day < v.day)) visitStore.set(k, { day: v.day, companyId: v.companyId });
    }
  }

  const rows = [];
  const unassigned = [];
  for (const r of byKey.values()) {
    const bills = purchases.get(r.key) ?? [];
    if (!r.lapsed && bills.some((b) => b.at >= new Date(r.at))) { skip('bought'); continue; }
    const last = lastCall.get(r.key);
    if (last?.outcome === 'wrong_number') { skip('wrongNumber'); continue; }
    if (last && new Date(last.createdAt) >= since) { skip('recentlyCalled'); continue; }
    if (listed.has(r.key)) { skip('alreadyListed'); continue; }

    const companyId = r.companyId ?? visitStore.get(r.key)?.companyId ?? bills.at(-1)?.companyId ?? null;
    const row = {
      mobileKey: r.key,
      customerName: r.customerName?.trim() || null,
      partyId: r.partyId ?? null,
      customerId: r.customerId ?? null,
      companyId,
      activityAt: new Date(r.at),
      value: r.value != null ? Math.round(Number(r.value)) : null,
      reasonText: r.texts.join(' · '),
    };
    if (companyId == null) { unassigned.push(row); continue; }
    if (params.storeIds && !params.storeIds.includes(companyId)) { skip('otherStore'); continue; }
    if (params.skipStoreId != null && companyId === params.skipStoreId) { skip('headOffice'); continue; }
    rows.push(row);
  }

  const sort = (a, b) => (Number(b.value) || 0) - (Number(a.value) || 0) || b.activityAt - a.activityAt;
  rows.sort(sort);
  unassigned.sort(sort);
  return { rows: rows.slice(0, MAX_ROWS), unassigned: unassigned.slice(0, MAX_ROWS), excluded, truncated: rows.length > MAX_ROWS };
}
