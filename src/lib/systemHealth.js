// src/lib/systemHealth.js
//
// System Health: one check-up of the whole POS, shown as a body (dashboard/system-health).
//
//   Front door   the live POS address from outside: page speed, server answering, SSL certificate, DNS
//   Brain        the POS server's own vitals (memory, CPU load, disk, uptime, build, unhandled errors)
//   Heart        OrnaVerse, from the POS server and from this admin
//   Lungs        databases: Mongo (POS + website), Postgres (tickets)
//   Nerves       other services: Zoho, Shopify, WebEngage, workflow backend, FreJun, Olocker, Nector, OneView
//   Blood flow   background syncs per store (sales, walk-in visits, schemes, customer details) and the change log
//   Pulse        today's activity per store: who is on the POS now, logins, failed logins, bills, walk-ins
//
// Brain, Lungs, Nerves and part of Heart come from the POS's own GET /api/health (lucira-pos
// lib/health/posHealth.js), signed with the secret stored here in systemHealthSettings. Both apps read that one
// Mongo document, so nothing needs setting on the AWS server. The POS refuses the full report while the switch
// is off.
//
// Each run is saved in systemHealthChecks for 30 days (TTL index) so the page can show history.

import { createHmac, randomBytes } from 'crypto';
import tls from 'tls';
import dns from 'dns';
import { COLLECTIONS } from './mongo';
import { ornaverseCall } from './ornaverse';
import { getStores } from './stores';
import { LIVE_PURCHASES, LIVE_SESSIONS } from './live';
import { resolveSession } from './posSessions';

const DEFAULT_POS_URL = 'https://pos.lucirajewelry.com';
const HISTORY_DAYS = 30;
const MIN_RUN_GAP_MS = 45_000;
const TIMEOUT_MS = 12_000;
const SLOW_MS = 3_000;
const STUCK_RUN_MS = 30 * 60_000;
const WALKIN_TAKE = 300;
const IST_OFFSET_MS = 330 * 60_000;

export class SystemHealthInputError extends Error {}

const RANK = { down: 3, warn: 2, unknown: 1, ok: 0, off: -1, info: -1 };
const worst = (statuses) =>
  statuses.reduce((w, s) => ((RANK[s] ?? -1) > (RANK[w] ?? -1) ? s : w), 'ok');

const cleanError = (err) =>
  String(err?.cause?.code || err?.code || err?.message || err || 'failed')
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/[A-Za-z0-9._~+/-]{32,}/g, '[hidden]')
    .slice(0, 160);

function withTimeout(promise, ms = TIMEOUT_MS) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${ms / 1000}s`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// A failure is tried once more after a second, so a one-off network blip doesn't show as an outage.
async function timed(fn) {
  let last;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt) await new Promise((r) => setTimeout(r, 1000));
    const started = Date.now();
    try {
      const out = await withTimeout(fn());
      const ms = Date.now() - started;
      const res = typeof out === 'object' && out ? { status: out.status ?? 'ok', detail: out.detail ?? null } : { status: 'ok', detail: out ?? null };
      if (attempt) res.detail = `${res.detail ?? ''} (answered on the second try)`.trim();
      if (res.status === 'ok' && ms > SLOW_MS) return { ...res, status: 'warn', ms, detail: `Slow: ${(ms / 1000).toFixed(1)}s · ${res.detail ?? ''}`.trim() };
      return { ...res, ms };
    } catch (err) {
      last = { status: 'down', ms: Date.now() - started, detail: cleanError(err) };
    }
  }
  return last;
}

// ── settings ──────────────────────────────────────────────────────────────────

let indexesReady = false;
async function ensureIndexes(db) {
  if (indexesReady) return;
  await db.collection(COLLECTIONS.SYSTEM_HEALTH_CHECKS).createIndex({ at: 1 }, { expireAfterSeconds: HISTORY_DAYS * 86_400 });
  indexesReady = true;
}

async function readSettingsDoc(db) {
  return db.collection(COLLECTIONS.SYSTEM_HEALTH_SETTINGS).findOne({ _id: 'master' });
}

/** Settings as the page sees them (never the secret). */
export async function getSettings(db) {
  const doc = await readSettingsDoc(db);
  return {
    enabled: doc?.enabled === true,
    posUrl: doc?.posUrl || DEFAULT_POS_URL,
    updatedAt: doc?.updatedAt ?? null,
    updatedBy: doc?.updatedBy ?? null,
  };
}

function normalisePosUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    throw new SystemHealthInputError('Enter the POS address, e.g. https://pos.lucirajewelry.com');
  }
  if (!/^https?:$/.test(url.protocol)) throw new SystemHealthInputError('The POS address must start with https://');
  return url.origin;
}

/** { enabled?: boolean, posUrl?: string } */
export async function updateSettings(db, input, by) {
  const set = { updatedAt: new Date(), updatedBy: by ?? 'admin' };
  if (input.enabled !== undefined) set.enabled = input.enabled === true;
  if (input.posUrl !== undefined) set.posUrl = normalisePosUrl(input.posUrl);
  await db.collection(COLLECTIONS.SYSTEM_HEALTH_SETTINGS).updateOne(
    { _id: 'master' },
    { $set: set, $setOnInsert: { secret: randomBytes(32).toString('hex'), createdAt: new Date() } },
    { upsert: true },
  );
}

// ── front door: the live address from outside ────────────────────────────────

function certificateCheck(host) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: TIMEOUT_MS }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (!cert?.valid_to) return reject(new Error('No certificate'));
      const days = Math.floor((new Date(cert.valid_to) - Date.now()) / 86_400_000);
      const issuer = cert.issuer?.O ?? 'unknown issuer';
      const detail = `${issuer} · expires ${new Date(cert.valid_to).toDateString()} (${days} days)`;
      // Let's Encrypt renews itself about 30 days before expiry; still under 21 days means renewal is failing.
      resolve({ status: days < 7 ? 'down' : days < 21 ? 'warn' : 'ok', detail, days });
    });
    socket.on('timeout', () => { socket.destroy(); reject(new Error('timed out')); });
    socket.on('error', reject);
  });
}

async function frontDoor(posUrl) {
  const url = new URL(posUrl);
  const [page, alive, certificate, dnsResult] = await Promise.all([
    timed(async () => {
      const res = await fetch(`${posUrl}/login`, { cache: 'no-store', redirect: 'manual' });
      res.body?.cancel().catch(() => {});
      if (res.status !== 200) return { status: res.status >= 500 ? 'down' : 'warn', detail: `Login page answered HTTP ${res.status}` };
      return 'Login page loads';
    }),
    timed(async () => {
      const res = await fetch(`${posUrl}/api/health`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      // Before the health route is deployed, the POS's catch-all API proxy answers it: 401 not_authenticated.
      if (res.status === 404 || (res.status === 401 && json?.error === 'not_authenticated')) {
        return { status: 'warn', detail: 'Health check not deployed on the POS yet' };
      }
      if (!res.ok || json?.status !== 'ok') return { status: 'down', detail: `POS server answered HTTP ${res.status}` };
      return 'POS server answering';
    }),
    url.protocol === 'https:'
      ? timed(() => certificateCheck(url.hostname))
      : Promise.resolve({ status: 'off', ms: null, detail: 'Not using https (local test address)' }),
    timed(async () => {
      const { address } = await dns.promises.lookup(url.hostname);
      return `Points to ${address}`;
    }),
  ]);
  return { page, alive, certificate, dns: dnsResult };
}

// ── the POS server's own report ───────────────────────────────────────────────

async function posReport(posUrl, secret) {
  const ts = Date.now();
  const signature = `${ts}.${createHmac('sha256', secret).update(`pos-health:${ts}`).digest('hex')}`;
  const started = Date.now();
  try {
    const res = await withTimeout(fetch(`${posUrl}/api/health`, { cache: 'no-store', headers: { 'x-pos-health-signature': signature } }), 20_000);
    const json = await res.json().catch(() => null);
    const ms = Date.now() - started;
    if (res.status === 404) return { state: 'not-deployed', ms };
    if (res.status === 401) return { state: json?.error === 'Not authorised' ? 'refused' : 'not-deployed', ms };
    if (res.status === 503) return { state: 'pos-db-down', ms };
    if (json?.reason === 'switched-off') return { state: 'switched-off', ms };
    if (!json?.connections) return { state: 'not-deployed', ms };
    return { state: 'ok', ms, report: json };
  } catch (err) {
    return { state: 'unreachable', ms: Date.now() - started, error: cleanError(err) };
  }
}

const POS_STATE_TEXT = {
  'not-deployed': 'The POS on this address does not have the health check yet (deploy the latest POS code).',
  refused: 'The POS refused the check (it reads a different database, or the secret did not match).',
  'pos-db-down': 'The POS server cannot reach its database, so it could not verify the check.',
  'switched-off': 'The POS has not picked up the switch yet: try again in about 30 seconds.',
  unreachable: 'The POS server did not answer.',
};

const unknownCheck = (detail) => ({ status: 'unknown', ms: null, detail });

function brain(pos) {
  if (pos.state !== 'ok') {
    return { status: pos.state === 'unreachable' || pos.state === 'pos-db-down' ? 'down' : 'unknown', vitals: null, notes: [POS_STATE_TEXT[pos.state] ?? pos.error] };
  }
  const v = pos.report.server;
  const notes = [];
  const statuses = [];
  const memUsed = v.machineMemory?.totalBytes ? 1 - v.machineMemory.freeBytes / v.machineMemory.totalBytes : null;
  if (memUsed != null) {
    statuses.push(memUsed > 0.95 ? 'down' : memUsed > 0.9 ? 'warn' : 'ok');
    if (memUsed > 0.9) notes.push(`Server memory ${Math.round(memUsed * 100)}% used`);
  }
  const loadPerCore = v.cpu ? v.cpu.load5 / (v.cpu.cores || 1) : null;
  if (loadPerCore != null && v.platform && !v.platform.startsWith('win')) {
    statuses.push(loadPerCore > 3 ? 'down' : loadPerCore > 1.5 ? 'warn' : 'ok');
    if (loadPerCore > 1.5) notes.push(`CPU busy: load ${v.cpu.load5.toFixed(1)} on ${v.cpu.cores} cores`);
  }
  const diskUsed = v.disk?.totalBytes ? 1 - v.disk.freeBytes / v.disk.totalBytes : null;
  if (diskUsed != null) {
    statuses.push(diskUsed > 0.97 ? 'down' : diskUsed > 0.9 ? 'warn' : 'ok');
    if (diskUsed > 0.9) notes.push(`Disk ${Math.round(diskUsed * 100)}% full`);
  }
  const lastErr = v.unhandledErrors?.lastAt ? Date.now() - new Date(v.unhandledErrors.lastAt) : null;
  if (lastErr != null && lastErr < 60 * 60_000) {
    statuses.push('warn');
    notes.push(`Background error in the last hour: ${v.unhandledErrors.last}`);
  }
  if (v.processUptimeSec < 15 * 60) notes.push('The POS server restarted in the last 15 minutes');
  return { status: worst(statuses), vitals: { ...v, memoryUsedPct: memUsed, diskUsedPct: diskUsed, loadPerCore }, notes };
}

// ── blood flow: background syncs (lucira-pos buyerSyncState_POS) ─────────────

const SYNC_KINDS = [
  { key: 'sales', label: 'Sales', re: /^LIVE\|(\d+)$/ },
  { key: 'visits', label: 'Walk-in visits', re: /^LIVE\|visits\|(\d+)$/ },
  { key: 'schemes', label: 'Schemes', re: /^LIVE\|schemes\|(\d+)$/ },
];

function slotState(slot) {
  if (!slot) return { state: 'never', status: 'info' };
  const lastSuccessAt = slot.lastOk ? (slot.lastOkAt ?? slot.lastFullAt ?? slot.lastFinishedAt ?? null) : null;
  const base = { lastFinishedAt: slot.lastFinishedAt ?? null, lastSuccessAt, retryAt: slot.retryAt ?? null };
  if (slot.runningSince) {
    const since = Date.now() - new Date(slot.runningSince);
    return since > STUCK_RUN_MS
      ? { ...base, state: 'stuck', status: 'warn', runningSince: slot.runningSince }
      : { ...base, state: 'running', status: 'ok', runningSince: slot.runningSince };
  }
  if (slot.lastOk === false) return { ...base, state: 'failed', status: 'warn', error: slot.lastError ?? null };
  return { ...base, state: 'ok', status: 'ok' };
}

async function bloodFlow(db) {
  const docs = await db.collection('buyerSyncState_POS').find({ _id: /^LIVE\|/ }).toArray();
  const byStore = new Map(); // companyId -> { sales, visits, schemes }
  let partyTotal = 0;
  let partyFailed = 0;
  for (const d of docs) {
    const id = String(d._id);
    if (/^LIVE\|party\|/.test(id)) {
      partyTotal += 1;
      if (d.lastOk === false) partyFailed += 1;
      continue;
    }
    for (const kind of SYNC_KINDS) {
      const m = id.match(kind.re);
      if (!m) continue;
      const companyId = Number(m[1]);
      if (!byStore.has(companyId)) byStore.set(companyId, {});
      byStore.get(companyId)[kind.key] = d;
    }
  }
  const meta = await db.collection(COLLECTIONS.ADMIN_META).findOne({ _id: 'collector' });
  return { byStore, party: { total: partyTotal, failed: partyFailed }, changeLogLastRunAt: meta?.lastRunAt ?? null };
}

// ── pulse: today's activity ───────────────────────────────────────────────────

function startOfTodayIst() {
  const now = new Date(Date.now() + IST_OFFSET_MS);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - IST_OFFSET_MS);
}

async function pulse(db) {
  const today = startOfTodayIst();
  const [sessions, failedLogins, bills] = await Promise.all([
    db.collection(COLLECTIONS.POS_SESSIONS)
      .find({ ...LIVE_SESSIONS, status: { $ne: 'failed' }, $or: [{ loginAt: { $gte: today } }, { lastActivityAt: { $gte: today } }] },
        { projection: { status: 1, isSuperAdmin: 1, stores: 1, loginAt: 1, lastActivityAt: 1, endedAt: 1, endReason: 1, idleTimeoutMs: 1 } })
      .toArray(),
    db.collection(COLLECTIONS.POS_SESSIONS).countDocuments({ ...LIVE_SESSIONS, status: 'failed', loginAt: { $gte: today } }),
    db.collection(COLLECTIONS.BUYER_PURCHASES)
      .aggregate([
        { $match: { $and: [LIVE_PURCHASES, { documentType: { $in: ['invoice', 'order'] } }, { $or: [{ documentDate: { $gte: today } }, { createdAt: { $gte: today } }] }] } },
        { $group: { _id: { store: '$companyId', type: '$documentType' }, n: { $sum: 1 }, last: { $max: '$createdAt' } } },
      ])
      .toArray(),
  ]);

  const perStore = new Map();
  const row = (id) => {
    if (!perStore.has(id)) perStore.set(id, { activeNow: 0, loginsToday: 0, lastActivityAt: null, invoices: 0, orders: 0, walkIns: 0 });
    return perStore.get(id);
  };
  let headOfficeActive = 0;
  let activeSessions = 0;
  for (const s of sessions) {
    const last = s.lastActivityAt ?? s.loginAt;
    // Same rule as the POS Sessions page: active until its own idle timeout passes.
    const active = resolveSession(s).state === 'active';
    if (active) activeSessions += 1;
    // Same rule as lib/posSessions.js: a login covering more than two stores is the head-office admin login,
    // and must not make every store look busy.
    if (s.isSuperAdmin || (s.stores?.length ?? 0) > 2) {
      if (active) headOfficeActive += 1;
      continue;
    }
    for (const st of s.stores ?? []) {
      const r = row(st.companyId);
      if (s.loginAt && new Date(s.loginAt) >= today) r.loginsToday += 1;
      if (active) r.activeNow += 1;
      if (last && (!r.lastActivityAt || new Date(last) > new Date(r.lastActivityAt))) r.lastActivityAt = last;
    }
  }
  for (const b of bills) {
    const r = row(b._id.store);
    if (b._id.type === 'invoice') r.invoices += b.n; else r.orders += b.n;
  }

  return { perStore, failedLogins, headOfficeActive, activeSessions, row, today };
}

// ── one full run ──────────────────────────────────────────────────────────────

function organ(status, checks, notes = []) {
  return { status: worst([status, ...Object.values(checks).map((c) => c.status)]), checks, notes };
}

async function runOnce(db) {
  let visits = null;
  const doc = await readSettingsDoc(db);
  const posUrl = doc?.posUrl || DEFAULT_POS_URL;
  const [front, pos, adminOrnaverse, adminMongo, blood, today, stores] = await Promise.all([
    frontDoor(posUrl),
    posReport(posUrl, doc.secret),
    // Today's walk-ins come from OrnaVerse itself (the POS's own copy only refreshes once a day); the same call is
    // the admin's signed-in OrnaVerse check. Newest first, so 300 covers a whole day across every store.
    timed(async () => {
      const data = await ornaverseCall('Services/CRM/CustomerVisits/List', { Skip: 0, Take: WALKIN_TAKE, Sort: ['date DESC'] });
      visits = data?.Entities ?? [];
      return 'Signed in and answering';
    }),
    timed(async () => { await db.command({ ping: 1 }); return 'Connected'; }),
    bloodFlow(db),
    pulse(db),
    getStores(db).catch(() => []),
  ]);

  let walkInsCapped = false;
  if (visits) {
    const todays = visits.filter((v) => v.date && new Date(v.date) >= today.today);
    walkInsCapped = todays.length >= WALKIN_TAKE;
    for (const v of todays) today.row(v.company_id).walkIns += 1;
  }
  const c = pos.report?.connections ?? {};
  const fromPos = (key) => c[key] ?? unknownCheck(POS_STATE_TEXT[pos.state] ?? 'Not checked');

  const heart = organ('ok', { posToOrnaverse: fromPos('ornaverse'), adminToOrnaverse: adminOrnaverse });
  const lungs = organ('ok', {
    posMongo: fromPos('mongo'),
    posWebsiteMongo: fromPos('websiteMongo'),
    posPostgres: fromPos('postgres'),
    adminMongo,
  });
  const nerves = organ('ok', Object.fromEntries(
    ['zoho', 'shopify', 'webengage', 'cadPanel', 'frejun', 'olocker', 'nector', 'oneview'].map((k) => [k, fromPos(k)]),
  ));
  const brainOrgan = brain(pos);

  // Stores: every known store, plus any id the syncs or sessions mention.
  const ids = new Set([...stores.map((s) => s.companyId), ...blood.byStore.keys(), ...today.perStore.keys()]);
  const info = new Map(stores.map((s) => [s.companyId, s]));
  const storeRows = [...ids].filter((id) => id != null).map((id) => {
    const syncs = blood.byStore.get(id) ?? {};
    const p = today.perStore.get(id) ?? { activeNow: 0, loginsToday: 0, lastActivityAt: null, invoices: 0, orders: 0, walkIns: 0 };
    const s = info.get(id);
    return {
      companyId: id,
      name: s?.name ?? `Store #${id}`,
      code: s?.code ?? null,
      isHeadOffice: !!s?.isHeadOffice,
      ...p,
      syncs: Object.fromEntries(SYNC_KINDS.map((k) => [k.key, slotState(syncs[k.key])])),
    };
  }).sort((a, b) => Number(a.isHeadOffice) - Number(b.isHeadOffice) || a.name.localeCompare(b.name));

  const syncStatuses = storeRows.flatMap((r) => Object.values(r.syncs).map((x) => x.status));
  const failing = storeRows.flatMap((r) => SYNC_KINDS.filter((k) => ['failed', 'stuck'].includes(r.syncs[k.key].state)).map((k) => `${r.name}: ${k.label}`));
  const bloodNotes = failing.length ? [`Not syncing: ${failing.join(', ')}`] : [];
  if (blood.party.failed) bloodNotes.push(`${blood.party.failed} of ${blood.party.total} customer-detail syncs last failed`);
  const changeLogAge = blood.changeLogLastRunAt ? Date.now() - new Date(blood.changeLogLastRunAt) : null;
  const bloodStatus = failing.length > storeRows.length / 2 ? 'down' : worst(syncStatuses);

  const organs = {
    frontDoor: organ('ok', front),
    brain: brainOrgan,
    heart,
    lungs,
    nerves,
    bloodFlow: { status: bloodStatus, notes: bloodNotes, party: blood.party, changeLogLastRunAt: blood.changeLogLastRunAt, changeLogAgeMs: changeLogAge },
    pulse: {
      status: 'info',
      activeStores: storeRows.filter((r) => r.activeNow > 0).length,
      activeDevices: today.activeSessions,
      headOfficeActive: today.headOfficeActive,
      failedLogins: today.failedLogins,
      invoices: storeRows.reduce((n, r) => n + r.invoices, 0),
      orders: storeRows.reduce((n, r) => n + r.orders, 0),
      walkIns: visits ? storeRows.reduce((n, r) => n + r.walkIns, 0) : null,
      walkInsCapped,
    },
  };
  const overall = worst(['frontDoor', 'brain', 'heart', 'lungs', 'nerves', 'bloodFlow'].map((k) => organs[k].status));

  return {
    at: new Date(),
    posUrl,
    posState: pos.state,
    posReportMs: pos.ms,
    overall,
    organs,
    stores: storeRows,
    timings: {
      page: front.page.ms,
      posToOrnaverse: c.ornaverse?.ms ?? null,
      posMongo: c.mongo?.ms ?? null,
    },
  };
}

let running = null;

/**
 * Runs a check-up and saves it, unless one ran in the last 45 seconds (then returns that one).
 * @returns {Promise<object|null>} the run, or null while the switch is off
 */
export async function runChecks(db, { force = false } = {}) {
  const doc = await readSettingsDoc(db);
  if (!doc?.enabled || !doc.secret) return null;
  await ensureIndexes(db);
  const col = db.collection(COLLECTIONS.SYSTEM_HEALTH_CHECKS);
  if (!force) {
    const last = await col.findOne({}, { sort: { at: -1 } });
    if (last && Date.now() - new Date(last.at) < MIN_RUN_GAP_MS) return last;
  }
  running ??= runOnce(db)
    .then(async (run) => {
      await col.insertOne(run);
      return run;
    })
    .finally(() => { running = null; });
  return running;
}

/** Settings, the latest run and the last 24 hours in brief, for the page. */
export async function getOverview(db) {
  const settings = await getSettings(db);
  const col = db.collection(COLLECTIONS.SYSTEM_HEALTH_CHECKS);
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const [latest, history] = await Promise.all([
    col.findOne({}, { sort: { at: -1 } }),
    col.find({ at: { $gte: since } }, {
      projection: {
        at: 1, overall: 1, timings: 1,
        'organs.frontDoor.status': 1, 'organs.brain.status': 1, 'organs.heart.status': 1,
        'organs.lungs.status': 1, 'organs.nerves.status': 1, 'organs.bloodFlow.status': 1,
      },
      sort: { at: 1 },
    }).toArray(),
  ]);
  return { settings, latest, history };
}
