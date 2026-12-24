'use client';

// System Health — the whole POS as a body: one check-up of the live address, the POS server, OrnaVerse, the
// databases, other services, the background syncs and today's activity per store. See lib/systemHealth.js.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, Brain, Cable, CircleAlert, CircleCheck, CircleHelp, CircleMinus, CircleX, DoorOpen, Droplets, HeartPulse,
  Power, RefreshCw, Save, Wind,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { dateTime } from '@/lib/format';
import { callApi, storeLabel } from '@/components/lossOfSale/api';

const API_URL = '/api/system-health';
const REFRESH_MS = 60_000;

const STATUS = {
  ok:      { label: 'Healthy',         tone: 'text-emerald-700 dark:text-emerald-400', dot: 'bg-emerald-500', ring: 'ring-emerald-600/30', icon: CircleCheck },
  warn:    { label: 'Needs attention', tone: 'text-amber-700 dark:text-amber-400',     dot: 'bg-amber-500',   ring: 'ring-amber-500/40',   icon: CircleAlert },
  down:    { label: 'Critical',        tone: 'text-red-700 dark:text-red-400',         dot: 'bg-red-500',     ring: 'ring-red-600/40',     icon: CircleX },
  unknown: { label: 'Unknown',         tone: 'text-slate-600 dark:text-slate-400',     dot: 'bg-slate-400',   ring: 'ring-slate-400/30',   icon: CircleHelp },
  off:     { label: 'Not set up',      tone: 'text-muted-foreground',                  dot: 'bg-muted-foreground/30', ring: '', icon: CircleMinus },
  info:    { label: 'Today',           tone: 'text-sky-700 dark:text-sky-400',         dot: 'bg-sky-500',     ring: 'ring-sky-500/30',     icon: Activity },
};
const st = (s) => STATUS[s] ?? STATUS.unknown;

const CHECK_LABELS = {
  page: 'Login page (speed from outside)',
  alive: 'POS server answering',
  certificate: 'SSL certificate',
  dns: 'Domain (DNS)',
  posToOrnaverse: 'POS server → OrnaVerse (reachable)',
  adminToOrnaverse: 'Admin → OrnaVerse (signed-in read)',
  posMongo: 'POS → Mongo (main database)',
  posWebsiteMongo: 'POS → Website database',
  posPostgres: 'POS → Postgres (tickets)',
  adminMongo: 'Admin → Mongo',
  zoho: 'Zoho CRM (Deals, meetings)',
  shopify: 'Shopify (product images)',
  webengage: 'WebEngage',
  cadPanel: 'CAD workflow panel (lucirajewelry.cloud)',
  frejun: 'FreJun (calls)',
  olocker: 'Olocker',
  nector: 'Nector (loyalty)',
  oneview: 'OneView',
};

const ORGANS = [
  { key: 'frontDoor', name: 'Live POS website', body: 'Front door', what: 'pos.lucirajewelry.com seen from outside: loads, speed, SSL, domain', icon: DoorOpen },
  { key: 'brain', name: 'POS server', body: 'Brain', what: 'The AWS server running the POS: memory, CPU, disk, uptime', icon: Brain },
  { key: 'heart', name: 'OrnaVerse', body: 'Heart', what: 'Catalogue, stock, billing, orders, customers', icon: HeartPulse },
  { key: 'lungs', name: 'Databases', body: 'Lungs', what: 'Mongo (POS + website) and Postgres (tickets)', icon: Wind },
  { key: 'nerves', name: 'Connected services', body: 'Nerves', what: 'Zoho, Shopify, WebEngage, CAD panel, FreJun, Olocker, Nector, OneView', icon: Cable },
  { key: 'bloodFlow', name: 'Background syncs', body: 'Blood flow', what: 'Sales, walk-ins, schemes and customer details copied per store', icon: Droplets },
];

function ago(iso) {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)} days ago`;
}
const ms = (v) => (v == null ? '' : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`);
const gb = (b) => (b == null ? '—' : `${(b / 1024 ** 3).toFixed(1)} GB`);
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
function uptime(sec) {
  if (sec == null) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

function StatusBadge({ status, label }) {
  const s = st(status);
  const Icon = s.icon;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${s.tone}`}>
      <Icon className="size-3.5" />
      {label ?? s.label}
    </span>
  );
}

// ── switch + address ──────────────────────────────────────────────────────────

function SettingsCard({ settings, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [posUrl, setPosUrl] = useState(settings.posUrl);
  const on = settings.enabled;

  const save = async (body) => {
    setBusy(true);
    setError(null);
    try {
      await callApi(`${API_URL}/settings`, { method: 'PATCH', body });
      await onChanged(body.enabled === true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className={on ? 'ring-emerald-600/40' : undefined}>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${on ? 'bg-emerald-600 text-white' : 'bg-muted text-muted-foreground'}`}>
              <Power className="size-5" />
            </span>
            <div>
              <p className="text-base font-semibold">System Health check-ups · {on ? 'On' : 'Off'}</p>
              <p className="text-sm text-muted-foreground">
                {on
                  ? 'Checks run every minute while this page is open, and whenever the scheduler calls it.'
                  : 'Off — nothing is checked, and the POS refuses to share its server details.'}
              </p>
              {settings.updatedAt && (
                <p className="mt-1 text-xs text-muted-foreground">Changed {dateTime(settings.updatedAt)} by {settings.updatedBy}</p>
              )}
            </div>
          </div>
          <label className="flex items-center gap-3 self-end sm:self-center">
            <span className="text-sm font-medium">{on ? 'On' : 'Off'}</span>
            <Switch size="lg" checked={on} disabled={busy} onCheckedChange={(next) => save({ enabled: next })} aria-label="System Health check-ups" />
          </label>
        </div>
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-center"
          onSubmit={(e) => { e.preventDefault(); save({ posUrl }); }}
        >
          <label htmlFor="pos-url" className="shrink-0 text-sm font-medium">POS address checked</label>
          <Input id="pos-url" value={posUrl} onChange={(e) => setPosUrl(e.target.value)} className="sm:max-w-sm" spellCheck={false} />
          <Button type="submit" variant="outline" disabled={busy || posUrl.trim() === settings.posUrl}>
            <Save /> Save address
          </Button>
        </form>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

// ── overall + history ─────────────────────────────────────────────────────────

const HEADLINE = { ok: 'POS is healthy', warn: 'POS needs attention', down: 'POS is in a critical state', unknown: 'POS status unknown' };

function OverallBanner({ latest, checking, onCheck }) {
  const s = st(latest.overall);
  const Icon = s.icon;
  const problems = ORGANS.filter((o) => ['warn', 'down', 'unknown'].includes(latest.organs[o.key]?.status));
  return (
    <Card className={s.ring}>
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <span className={`relative flex size-14 shrink-0 items-center justify-center rounded-2xl ${s.dot} text-white`}>
            <Icon className="size-7" />
          </span>
          <div>
            <p className="text-xl font-semibold">{HEADLINE[latest.overall] ?? 'POS status unknown'}</p>
            <p className="text-sm text-muted-foreground">
              {problems.length
                ? `Look at: ${problems.map((o) => o.name).join(', ')}`
                : 'Every part of the POS checked out fine.'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Checked {ago(latest.at)} ({dateTime(latest.at)}) · {latest.posUrl}
            </p>
          </div>
        </div>
        <Button onClick={onCheck} disabled={checking} className="self-end sm:self-center">
          <RefreshCw className={checking ? 'animate-spin' : undefined} /> {checking ? 'Checking…' : 'Check now'}
        </Button>
      </CardContent>
    </Card>
  );
}

function HistoryStrip({ history }) {
  if (!history?.length) return null;
  const rows = [{ key: 'overall', name: 'Overall' }, ...ORGANS];
  const pick = (h, key) => (key === 'overall' ? h.overall : h.organs?.[key]?.status);
  const slowest = Math.max(...history.map((h) => h.timings?.page ?? 0), 1);
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <p className="font-semibold">Last 24 hours</p>
          <p className="text-xs text-muted-foreground">{history.length} check-ups · oldest on the left</p>
        </div>
        <div className="flex flex-col gap-1.5">
          {rows.map((r) => (
            <div key={r.key} className="flex items-center gap-3">
              <span className="w-36 shrink-0 text-xs text-muted-foreground">{r.name}</span>
              <div className="flex h-4 min-w-0 flex-1 gap-px overflow-hidden rounded">
                {history.map((h) => (
                  <span
                    key={`${r.key}-${h._id}`}
                    className={`h-full min-w-0.5 flex-1 ${st(pick(h, r.key)).dot}`}
                    title={`${dateTime(h.at)} · ${st(pick(h, r.key)).label}`}
                  />
                ))}
              </div>
            </div>
          ))}
          <div className="flex items-end gap-3">
            <span className="w-36 shrink-0 text-xs text-muted-foreground">Website speed</span>
            <div className="flex h-10 min-w-0 flex-1 items-end gap-px">
              {history.map((h) => (
                <span
                  key={`speed-${h._id}`}
                  className={`min-w-0.5 flex-1 rounded-t-sm ${h.timings?.page > 3000 ? 'bg-amber-500' : 'bg-primary/60'}`}
                  style={{ height: `${Math.max(4, ((h.timings?.page ?? 0) / slowest) * 100)}%` }}
                  title={`${dateTime(h.at)} · ${ms(h.timings?.page) || 'no answer'}`}
                />
              ))}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ── organs ────────────────────────────────────────────────────────────────────

function CheckList({ checks }) {
  return (
    <ul className="flex flex-col divide-y">
      {Object.entries(checks).map(([key, c]) => (
        <li key={key} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
          <div className="min-w-0">
            <p className="text-sm">{CHECK_LABELS[key] ?? key}</p>
            {c.detail && <p className="break-words text-xs text-muted-foreground">{c.detail}</p>}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-0.5">
            <StatusBadge status={c.status} label={c.status === 'ok' ? 'OK' : undefined} />
            {c.ms != null && <span className="text-xs tabular-nums text-muted-foreground">{ms(c.ms)}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Notes({ notes }) {
  if (!notes?.length) return null;
  return (
    <ul className="flex flex-col gap-1 rounded-lg bg-muted/60 p-3 text-xs">
      {notes.map((n) => <li key={n}>{n}</li>)}
    </ul>
  );
}

function Metric({ label, value, hint, warn }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${warn ? 'text-amber-700 dark:text-amber-400' : ''}`}>{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function BrainBody({ organ }) {
  const v = organ.vitals;
  if (!v) return <Notes notes={organ.notes} />;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <Metric label="Server memory used" value={pct(v.memoryUsedPct)} hint={`${gb(v.machineMemory.totalBytes - v.machineMemory.freeBytes)} of ${gb(v.machineMemory.totalBytes)}`} warn={v.memoryUsedPct > 0.9} />
        <Metric label="CPU load (5 min)" value={v.cpu.load5.toFixed(2)} hint={`${v.cpu.cores} cores · ${(v.loadPerCore ?? 0).toFixed(2)} per core`} warn={v.loadPerCore > 1.5} />
        <Metric label="Disk used" value={pct(v.diskUsedPct)} hint={v.disk ? `${gb(v.disk.freeBytes)} free` : 'not available'} warn={v.diskUsedPct > 0.9} />
        <Metric label="POS app memory" value={gb(v.processMemory.rssBytes)} hint={`heap ${gb(v.processMemory.heapUsedBytes)}`} />
        <Metric label="POS running for" value={uptime(v.processUptimeSec)} hint={`machine up ${uptime(v.machineUptimeSec)}`} />
        <Metric label="Background errors" value={v.unhandledErrors.count} hint={v.unhandledErrors.lastAt ? `last ${ago(v.unhandledErrors.lastAt)}` : 'since start'} />
      </div>
      <p className="text-xs text-muted-foreground">
        Build {v.buildId ?? 'dev'} · Node {v.nodeVersion} · {v.platform}
      </p>
      <Notes notes={organ.notes} />
    </div>
  );
}

function BloodFlowBody({ organ, stores }) {
  const counts = { ok: 0, problem: 0, never: 0 };
  for (const s of stores) for (const x of Object.values(s.syncs)) {
    if (x.state === 'never') counts.never += 1;
    else if (x.state === 'failed' || x.state === 'stuck') counts.problem += 1;
    else counts.ok += 1;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        <Metric label="Syncs healthy" value={counts.ok} />
        <Metric label="Failing or stuck" value={counts.problem} warn={counts.problem > 0} />
        <Metric label="Never run" value={counts.never} hint="store not used yet" />
      </div>
      <p className="text-xs text-muted-foreground">
        Customer-detail syncs: {organ.party.total - organ.party.failed} of {organ.party.total} fine ·
        Admin change log last ran {ago(organ.changeLogLastRunAt)}
      </p>
      <Notes notes={organ.notes} />
      <p className="text-xs text-muted-foreground">Per-store detail is in the table below.</p>
    </div>
  );
}

function OrganCard({ organ, def, stores }) {
  const Icon = def.icon;
  const s = st(organ.status);
  return (
    <Card className={organ.status === 'ok' ? undefined : s.ring}>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={`flex size-10 items-center justify-center rounded-xl bg-muted ${s.tone}`}>
              <Icon className="size-5" />
            </span>
            <div>
              <p className="flex items-center gap-2 font-semibold">
                {def.name}
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">{def.body}</span>
              </p>
              <p className="text-xs text-muted-foreground">{def.what}</p>
            </div>
          </div>
          <StatusBadge status={organ.status} />
        </div>
        {def.key === 'brain' && <BrainBody organ={organ} />}
        {def.key === 'bloodFlow' && <BloodFlowBody organ={organ} stores={stores} />}
        {organ.checks && <CheckList checks={organ.checks} />}
        {def.key !== 'brain' && def.key !== 'bloodFlow' && <Notes notes={organ.notes} />}
      </CardContent>
    </Card>
  );
}

function PulseCard({ pulse }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-sky-700 dark:text-sky-400">
            <Activity className="size-5" />
          </span>
          <div>
            <p className="flex items-center gap-2 font-semibold">
              Today&apos;s activity
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">Pulse</span>
            </p>
            <p className="text-xs text-muted-foreground">Across all stores, right now and since midnight</p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Metric label="Stores on the POS now" value={pulse.activeStores} />
          <Metric label="Devices on the POS now" value={pulse.activeDevices} hint={pulse.headOfficeActive ? `${pulse.headOfficeActive} head office` : undefined} />
          <Metric label="Bills today" value={pulse.invoices} />
          <Metric label="Orders today" value={pulse.orders} />
          <Metric label="Walk-ins today" value={pulse.walkIns == null ? '—' : `${pulse.walkIns}${pulse.walkInsCapped ? '+' : ''}`} hint="from OrnaVerse" />
          <Metric label="Failed logins today" value={pulse.failedLogins} warn={pulse.failedLogins >= 10} />
        </div>
      </CardContent>
    </Card>
  );
}

// ── stores table ──────────────────────────────────────────────────────────────

const SYNC_TEXT = { ok: 'OK', running: 'Running', stuck: 'Stuck', failed: 'Failed', never: 'Not yet' };

function SyncCell({ sync }) {
  const status = sync.state === 'never' ? 'off' : sync.status;
  const when = sync.state === 'failed' ? sync.lastFinishedAt : sync.state === 'running' || sync.state === 'stuck' ? sync.runningSince : sync.lastSuccessAt;
  const title = [sync.error && `Error: ${sync.error}`, sync.retryAt && `Retries ${dateTime(sync.retryAt)}`].filter(Boolean).join(' · ') || undefined;
  return (
    <div title={title}>
      <StatusBadge status={status} label={SYNC_TEXT[sync.state]} />
      {when && <p className="text-xs text-muted-foreground">{ago(when)}</p>}
    </div>
  );
}

function StoresTable({ stores }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div>
          <p className="font-semibold">Stores</p>
          <p className="text-xs text-muted-foreground">
            On the POS now = signed in and not yet timed out (same rule as POS Sessions). Syncs run when a store first opens the POS each day.
          </p>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store</TableHead>
                <TableHead>On the POS now</TableHead>
                <TableHead>Last activity</TableHead>
                <TableHead className="text-right">Logins</TableHead>
                <TableHead className="text-right">Bills</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Walk-ins</TableHead>
                <TableHead>Sales sync</TableHead>
                <TableHead>Walk-in sync</TableHead>
                <TableHead>Scheme sync</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stores.map((s) => (
                <TableRow key={s.companyId}>
                  <TableCell className="font-medium">{storeLabel(s.name, s.code)}</TableCell>
                  <TableCell>
                    {s.activeNow > 0
                      ? <Badge className="bg-emerald-600 text-white">{s.activeNow} device{s.activeNow > 1 ? 's' : ''}</Badge>
                      : <span className="text-xs text-muted-foreground">Not now</span>}
                  </TableCell>
                  <TableCell className="text-xs">{s.lastActivityAt ? ago(s.lastActivityAt) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.loginsToday}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.invoices}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.orders}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.walkIns}</TableCell>
                  <TableCell><SyncCell sync={s.syncs.sales} /></TableCell>
                  <TableCell><SyncCell sync={s.syncs.visits} /></TableCell>
                  <TableCell><SyncCell sync={s.syncs.schemes} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

// ── colour key ────────────────────────────────────────────────────────────────

const LEGEND = [
  ['ok', 'Working normally.'],
  ['warn', 'Working, but slow (over 3 s), or one part is failing — keep an eye on it.'],
  ['down', 'Not working — stores are likely affected.'],
  ['unknown', 'Could not be checked (e.g. the POS server has not got the health check deployed yet).'],
  ['off', 'This service is not set up on that server, or a sync has never run.'],
  ['info', 'For information only — not a health signal.'],
];

function Legend() {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2">
        <p className="font-semibold">Colour key</p>
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
          {LEGEND.map(([status, text]) => (
            <li key={status} className="flex items-start gap-2 text-sm">
              <span className={`mt-1 size-3 shrink-0 rounded-sm ${st(status).dot}`} />
              <span><span className={`font-medium ${st(status).tone}`}>{st(status).label}</span> — {text}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          The overall status is the worst of the six cards. Speeds are measured from this admin&apos;s server, not from the stores.
        </p>
      </CardContent>
    </Card>
  );
}

// ── devices & logins (same records as the POS Sessions page) ─────────────────

const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const SESSION_TONE = {
  'Active now': 'bg-emerald-600 text-white',
  'Failed login': 'bg-red-600 text-white',
};

function DevicesCard({ stores }) {
  const [from, setFrom] = useState(todayIst);
  const [to, setTo] = useState(todayIst);
  const [store, setStore] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ from, to, ...(store && { store }) });
    const timer = setTimeout(() => {
      callApi(`/api/pos-sessions?${q}`)
        .then((d) => { if (!cancelled) { setRows(d.rows); setError(null); } })
        .catch((err) => { if (!cancelled) setError(err.message); });
    }, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [from, to, store]);

  const needle = search.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !needle
    || [r.username, r.ip, r.device, r.store].some((v) => String(v ?? '').toLowerCase().includes(needle)));
  const devices = new Set(shown.filter((r) => r.status !== 'Failed login').map((r) => `${r.device}|${r.ip}`));
  const activeNow = shown.filter((r) => r.status === 'Active now').length;
  const failed = shown.filter((r) => r.status === 'Failed login').length;
  const activityHref = `/dashboard/activity?${new URLSearchParams({ from, to, ...(store && { store }) })}`;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-semibold">Devices &amp; logins</p>
            <p className="text-xs text-muted-foreground">
              Every POS login in the dates you pick: who (login ID), which store, which device and IP, and when. Kept permanently.
            </p>
          </div>
          <a href={activityHref} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
            See what they did in these dates → Activity Log
          </a>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium">From
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value || to)} className="w-40" />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">To
            <Input type="date" value={to} min={from} max={todayIst()} onChange={(e) => setTo(e.target.value || from)} className="w-40" />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">Store
            <select value={store} onChange={(e) => setStore(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
              <option value="">All stores</option>
              {stores.map((s) => <option key={s.companyId} value={s.companyId}>{storeLabel(s.name, s.code)}</option>)}
            </select>
          </label>
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs font-medium">Search
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Login ID, IP or device" />
          </label>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!rows && !error && <Skeleton className="h-24 w-full" />}
        {rows && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Metric label="Logins" value={shown.length - failed} />
              <Metric label="Different devices (device + IP)" value={devices.size} />
              <Metric label="Active now" value={activeNow} />
              <Metric label="Failed logins" value={failed} warn={failed >= 10} />
            </div>
            <div className="max-h-128 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Status</TableHead>
                    <TableHead>Login ID</TableHead>
                    <TableHead>Store</TableHead>
                    <TableHead>Device</TableHead>
                    <TableHead>IP address</TableHead>
                    <TableHead>Logged in</TableHead>
                    <TableHead>Last activity</TableHead>
                    <TableHead>Logged out</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.length === 0 && (
                    <TableRow><TableCell colSpan={8} className="text-center text-sm text-muted-foreground">No POS logins for these dates.</TableCell></TableRow>
                  )}
                  {shown.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Badge variant={SESSION_TONE[r.status] ? undefined : 'outline'} className={SESSION_TONE[r.status]}>{r.status}</Badge>
                      </TableCell>
                      <TableCell className="font-medium">{r.username ?? '—'}</TableCell>
                      <TableCell className="text-xs">{r.store ?? '—'}</TableCell>
                      <TableCell className="text-xs">{r.device ?? '—'}</TableCell>
                      <TableCell className="font-mono text-xs">{r.ip ?? '—'}</TableCell>
                      <TableCell className="text-xs">{dateTime(r.loginAt)}</TableCell>
                      <TableCell className="text-xs">{r.lastActivityAt ? dateTime(r.lastActivityAt) : '—'}</TableCell>
                      <TableCell className="text-xs">{r.endedAt ? dateTime(r.endedAt) : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ── page ──────────────────────────────────────────────────────────────────────

export default function SystemHealthPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [, setTick] = useState(0);
  const checkingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      setData(await callApi(API_URL));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const check = useCallback(async (force = false) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      await callApi(API_URL, { method: 'POST', body: { force: force === true } });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [load]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    return () => clearTimeout(first);
  }, [load]);

  const enabled = data?.settings?.enabled;
  useEffect(() => {
    if (!enabled) return undefined;
    const first = setTimeout(check, 0);
    const timer = setInterval(check, REFRESH_MS);
    const clock = setInterval(() => setTick((t) => t + 1), 15_000);
    return () => { clearTimeout(first); clearInterval(timer); clearInterval(clock); };
  }, [enabled, check]);

  const latest = data?.latest;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">System Health</h1>
        <p className="text-sm text-muted-foreground">
          A check-up of the whole POS: the live address, its server, OrnaVerse, databases, connected services, syncs and today&apos;s activity.
        </p>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!data && !error && <Skeleton className="h-40 w-full" />}

      {data && <SettingsCard key={`${data.settings.posUrl}|${data.settings.enabled}`} settings={data.settings} onChanged={load} />}

      {enabled && !latest && (
        <Card><CardContent className="flex items-center gap-3 text-sm text-muted-foreground"><RefreshCw className="size-4 animate-spin" /> Running the first check-up…</CardContent></Card>
      )}

      {enabled && latest && (
        <>
          <OverallBanner latest={latest} checking={checking} onCheck={() => check(true)} />
          <Legend />
          <PulseCard pulse={latest.organs.pulse} />
          <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {ORGANS.map((def) => (
              <OrganCard key={def.key} def={def} organ={latest.organs[def.key]} stores={latest.stores} />
            ))}
          </div>
          <HistoryStrip history={data.history} />
          <StoresTable stores={latest.stores} />
          <DevicesCard stores={latest.stores} />
        </>
      )}
    </div>
  );
}
