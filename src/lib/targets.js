// src/lib/targets.js
//
// Monthly store targets: set here, shown on each store's POS dashboard with its progress
// (lucira-pos reads storeTargets — see its lib/mongo/storeTargets.js and lib/targets/progress.js).
//
//   storeTargets             { _id: "<YYYY-MM>|<companyId>", month, companyId,
//                              targets: { salesRevenue?, walkIns?, schemeEnrollments?, schemeValue? },
//                              version, createdAt, createdBy, updatedAt, updatedBy }
//   storeTargetLog           one row per changed value: { month, companyId, metric, from, to, by, at }
//   storeTargetProgress_POS  written by the POS whenever a store's dashboard works out its progress —
//                            read here so both apps show exactly the same numbers.
//
// One record per store and month, so editing one store, several or all of them writes the same records and
// nothing overlaps. Each save names the version it was based on; if someone else saved that store in the
// meantime, that store is reported as a conflict instead of being silently overwritten.

import { COLLECTIONS } from './mongo';
import { getStores } from './stores';

// Keys are stored and read by lucira-pos (its constants/storeTargets.js) — keep both in step.
export const TARGET_METRICS = [
  { key: 'salesRevenue',      label: 'Sales revenue (₹)',        unit: 'inr',   help: 'Posted invoices + orders, gross; cancelled and drafts excluded' },
  { key: 'walkIns',           label: 'Customer walk-ins',        unit: 'count', help: 'Walk-ins registered at the store' },
  { key: 'schemeEnrollments', label: 'Scheme enrolments',        unit: 'count', help: 'New scheme enrolments, cancelled excluded' },
  { key: 'schemeValue',       label: 'Scheme monthly value (₹)', unit: 'inr',   help: 'Total monthly instalment of new enrolments' },
];
const METRIC = new Map(TARGET_METRICS.map((m) => [m.key, m]));

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MAX_VALUE = 1e12;
const MAX_CHANGES = 500;

export class TargetInputError extends Error {}

const IST_OFFSET_MS = 330 * 60 * 1000;
/** The current month in India, YYYY-MM. */
export function currentIstMonth(now = Date.now()) {
  const d = new Date(now + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Validates YYYY-MM within two years either side of today; throws TargetInputError. */
export function parseMonth(value) {
  const m = MONTH_RE.exec(String(value ?? ''));
  if (!m) throw new TargetInputError('Month must be YYYY-MM.');
  const [cy, cm] = currentIstMonth().split('-').map(Number);
  const offset = (Number(m[1]) - cy) * 12 + (Number(m[2]) - cm);
  if (Math.abs(offset) > 24) throw new TargetInputError('Pick a month within two years of today.');
  return m[0];
}

const docId = (month, companyId) => `${month}|${companyId}`;

/** Every store for the month: its targets, version and the POS's latest progress. */
export async function getMonthTargets(db, month) {
  const [stores, docs, progress, log] = await Promise.all([
    getStores(db),
    db.collection(COLLECTIONS.STORE_TARGETS).find({ month }).toArray(),
    db.collection(COLLECTIONS.STORE_TARGET_PROGRESS).find({ environment: 'LIVE', month }).toArray(),
    db.collection(COLLECTIONS.STORE_TARGET_LOG).find({ month }).sort({ at: -1 }).limit(100).toArray(),
  ]);
  const byStore = new Map(docs.map((d) => [d.companyId, d]));
  const progressByStore = new Map(progress.map((p) => [p.companyId, p]));
  const names = new Map(stores.map((s) => [s.companyId, s.name]));

  // Stores no longer listed but holding targets this month still show, so nothing is hidden.
  const ids = [...new Set([...stores.map((s) => s.companyId), ...docs.map((d) => d.companyId)])];
  const rows = ids.map((companyId) => {
    const store = stores.find((s) => s.companyId === companyId);
    const doc = byStore.get(companyId);
    const p = progressByStore.get(companyId);
    return {
      companyId,
      name: store?.name ?? `Store #${companyId}`,
      isHeadOffice: !!store?.isHeadOffice,
      targets: doc?.targets ?? {},
      version: doc?.version ?? 0,
      updatedAt: doc?.updatedAt ?? null,
      updatedBy: doc?.updatedBy ?? null,
      progress: p ? { metrics: p.metrics ?? [], computedAt: p.computedAt ?? null } : null,
    };
  }).sort((a, b) => Number(a.isHeadOffice) - Number(b.isHeadOffice) || a.name.localeCompare(b.name));

  return {
    month,
    metrics: TARGET_METRICS,
    rows,
    log: log.map((l) => ({
      store: names.get(l.companyId) ?? `Store #${l.companyId}`,
      metric: METRIC.get(l.metric)?.label ?? l.metric,
      from: l.from ?? null,
      to: l.to ?? null,
      by: l.by ?? null,
      at: l.at,
    })),
  };
}

function cleanTargets(input, current) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TargetInputError('Invalid targets.');
  const next = { ...current };
  for (const [key, raw] of Object.entries(input)) {
    const metric = METRIC.get(key);
    if (!metric) throw new TargetInputError(`Unknown target "${key}".`);
    if (raw === null || String(raw).trim() === '' || Number(raw) === 0) {
      delete next[key]; // cleared: the POS hides this metric for the store
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > MAX_VALUE) throw new TargetInputError(`${metric.label}: enter a positive number.`);
    if (metric.unit === 'count' && !Number.isInteger(value)) throw new TargetInputError(`${metric.label}: enter a whole number.`);
    next[key] = metric.unit === 'inr' ? Math.round(value) : value;
  }
  return next;
}

/**
 * Saves changed stores for one month.
 * @param {{ companyId: number, version: number, targets: Record<string, number|null> }[]} changes
 * @returns {Promise<{ saved: number[], conflicts: number[], unchanged: number[] }>}
 */
export async function saveMonthTargets(db, month, changes, username) {
  if (!Array.isArray(changes) || !changes.length) throw new TargetInputError('Nothing to save.');
  if (changes.length > MAX_CHANGES) throw new TargetInputError('Too many stores in one save.');

  const known = new Set((await getStores(db)).map((s) => s.companyId));
  const col = db.collection(COLLECTIONS.STORE_TARGETS);
  const seen = new Set();
  const plan = [];

  // Validate everything first, so a bad value saves nothing at all.
  for (const change of changes) {
    const companyId = Number(change?.companyId);
    const version = Number(change?.version);
    if (!Number.isInteger(companyId) || seen.has(companyId)) throw new TargetInputError('Invalid or repeated store.');
    if (!Number.isInteger(version) || version < 0) throw new TargetInputError('Invalid version — reload the page.');
    seen.add(companyId);
    plan.push({ companyId, version, input: change.targets });
  }
  const current = new Map((await col.find({ _id: { $in: plan.map((p) => docId(month, p.companyId)) } }).toArray()).map((d) => [d.companyId, d]));
  for (const p of plan) {
    if (!known.has(p.companyId) && !current.has(p.companyId)) throw new TargetInputError('One of the stores no longer exists — reload and try again.');
    p.next = cleanTargets(p.input, current.get(p.companyId)?.targets ?? {});
  }

  const saved = [];
  const conflicts = [];
  const unchanged = [];
  const log = [];
  const now = new Date();

  for (const p of plan) {
    const doc = current.get(p.companyId);
    if ((doc?.version ?? 0) !== p.version) { conflicts.push(p.companyId); continue; }
    const before = doc?.targets ?? {};
    const keys = [...new Set([...Object.keys(before), ...Object.keys(p.next)])].filter((k) => before[k] !== p.next[k]);
    if (!keys.length) { unchanged.push(p.companyId); continue; }

    let ok;
    if (!doc) {
      try {
        await col.insertOne({
          _id: docId(month, p.companyId), month, companyId: p.companyId, targets: p.next, version: 1,
          createdAt: now, createdBy: username, updatedAt: now, updatedBy: username,
        });
        ok = true;
      } catch (err) {
        if (err?.code !== 11000) throw err;
        ok = false; // someone created it a moment ago
      }
    } else {
      const res = await col.updateOne(
        { _id: doc._id, version: p.version },
        { $set: { targets: p.next, updatedAt: now, updatedBy: username }, $inc: { version: 1 } },
      );
      ok = res.matchedCount === 1;
    }
    if (!ok) { conflicts.push(p.companyId); continue; }
    saved.push(p.companyId);
    for (const k of keys) log.push({ month, companyId: p.companyId, metric: k, from: before[k] ?? null, to: p.next[k] ?? null, by: username, at: now });
  }

  if (log.length) {
    await db.collection(COLLECTIONS.STORE_TARGET_LOG).insertMany(log, { ordered: false })
      .catch((err) => console.error('[targets] log', err?.message));
  }
  return { saved, conflicts, unchanged };
}
