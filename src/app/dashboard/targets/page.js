'use client';

// Monthly store targets: set per store (one, several or all at once), shown on each store's POS dashboard
// with its progress. See lib/targets.js. The Progress tab shows what the POS itself last worked out, so head
// office and the store always see the same numbers.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Copy, Percent, Save, Search, Target, Undo2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { dateTime } from '@/lib/format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (m) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
const shiftMonth = (m, by) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** ₹ in Indian short form: ₹4,500 · ₹18.4L · ₹3.25Cr */
const trim = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)).replace(/\.?0+$/, '');
function inr(n) {
  const v = Math.round(Number(n) || 0);
  if (v >= 1e7) return `₹${trim(v / 1e7)}Cr`;
  if (v >= 1e5) return `₹${trim(v / 1e5)}L`;
  return `₹${v.toLocaleString('en-IN')}`;
}
const fmt = (unit, n) => (n == null || n === '' ? '—' : unit === 'inr' ? inr(n) : Number(n).toLocaleString('en-IN'));

async function callApi(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, {
    method,
    cache: 'no-store',
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Draft values are strings as typed; '' clears a target.
const savedText = (row, key) => (row.targets?.[key] != null ? String(row.targets[key]) : '');
const cleanNumber = (s) => s.replace(/[,\s₹]/g, '');

function TargetGrid({ data, drafts, setDrafts, selected, setSelected, query }) {
  const shown = data.rows.filter((r) => r.name.toLowerCase().includes(query.trim().toLowerCase()));
  const allShownPicked = shown.length > 0 && shown.every((r) => selected.has(r.companyId));

  const setCell = (companyId, key, value) => setDrafts((d) => {
    const next = new Map(d);
    next.set(companyId, { ...(next.get(companyId) ?? {}), [key]: cleanNumber(value) });
    return next;
  });

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-190 text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="w-10 px-3 py-2">
              <input type="checkbox" className="size-4 accent-primary" aria-label="Select all shown stores" checked={allShownPicked}
                onChange={() => setSelected((s) => {
                  const next = new Set(s);
                  for (const r of shown) (allShownPicked ? next.delete(r.companyId) : next.add(r.companyId));
                  return next;
                })} />
            </th>
            <th className="px-3 py-2 font-medium">Store</th>
            {data.metrics.map((m) => <th key={m.key} className="px-3 py-2 font-medium" title={m.help}>{m.label}</th>)}
            <th className="px-3 py-2 font-medium">Last changed</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.companyId} className="border-t align-top">
              <td className="px-3 py-2">
                <input type="checkbox" className="mt-2 size-4 accent-primary" aria-label={`Select ${r.name}`} checked={selected.has(r.companyId)}
                  onChange={() => setSelected((s) => {
                    const next = new Set(s);
                    if (next.has(r.companyId)) next.delete(r.companyId); else next.add(r.companyId);
                    return next;
                  })} />
              </td>
              <td className="px-3 py-2">
                <div className="pt-1.5 font-medium">{r.name}</div>
                {r.isHeadOffice && <div className="text-xs text-muted-foreground">Head office</div>}
              </td>
              {data.metrics.map((m) => {
                const draft = drafts.get(r.companyId)?.[m.key];
                const value = draft ?? savedText(r, m.key);
                const changed = draft != null && draft !== savedText(r, m.key);
                const bad = value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0 || (m.unit === 'count' && !Number.isInteger(Number(value))));
                return (
                  <td key={m.key} className="px-3 py-2">
                    <Input
                      id={`t-${r.companyId}-${m.key}`}
                      inputMode="numeric"
                      value={value}
                      placeholder="—"
                      aria-label={`${r.name}: ${m.label}`}
                      aria-invalid={bad || undefined}
                      onChange={(e) => setCell(r.companyId, m.key, e.target.value)}
                      className={`h-9 w-32 text-right tabular-nums ${changed ? 'border-primary bg-primary/5' : ''} ${bad ? 'border-destructive' : ''}`}
                    />
                    <div className="mt-0.5 h-4 text-right text-xs text-muted-foreground">
                      {bad ? <span className="text-destructive">{m.unit === 'count' ? 'Whole number' : 'Number'}</span> : m.unit === 'inr' && value ? inr(value) : ''}
                    </div>
                  </td>
                );
              })}
              <td className="px-3 py-2 pt-3.5 text-xs text-muted-foreground">
                {r.updatedAt ? <>{dateTime(r.updatedAt)}{r.updatedBy ? <><br />{r.updatedBy}</> : null}</> : '—'}
              </td>
            </tr>
          ))}
          {!shown.length && (
            <tr><td colSpan={data.metrics.length + 3} className="px-3 py-6 text-center text-muted-foreground">No store matches.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ProgressTable({ data }) {
  const withTargets = data.rows.filter((r) => Object.keys(r.targets ?? {}).length);
  if (!withTargets.length) return <p className="text-sm text-muted-foreground">No targets set for {monthLabel(data.month)}.</p>;

  const share = (r) => {
    const ms = r.progress?.metrics ?? [];
    return ms.length ? ms.reduce((s, m) => s + (m.target ? m.actual / m.target : 0), 0) / ms.length : -1;
  };
  const rows = [...withTargets].sort((a, b) => share(a) - share(b));

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-190 text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Store</th>
            {data.metrics.map((m) => <th key={m.key} className="px-3 py-2 font-medium">{m.label}</th>)}
            <th className="px-3 py-2 font-medium">As of</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const pm = new Map((r.progress?.metrics ?? []).map((m) => [m.key, m]));
            return (
              <tr key={r.companyId} className="border-t">
                <td className="px-3 py-2 font-medium">{r.name}</td>
                {data.metrics.map((m) => {
                  const target = r.targets?.[m.key];
                  if (!target) return <td key={m.key} className="px-3 py-2 text-muted-foreground">—</td>;
                  const p = pm.get(m.key);
                  if (!p) return <td key={m.key} className="px-3 py-2 text-muted-foreground">of {fmt(m.unit, target)}</td>;
                  if (!p.ready) return <td key={m.key} className="px-3 py-2 text-muted-foreground">Counting…</td>;
                  const pct = Math.round((p.actual / target) * 100);
                  return (
                    <td key={m.key} className="px-3 py-2 whitespace-nowrap">
                      <span className="font-medium">{fmt(m.unit, p.actual)}</span>
                      <span className="text-muted-foreground"> of {fmt(m.unit, target)}</span>
                      <Badge variant={pct >= 100 ? 'default' : 'outline'} className="ml-2">{pct}%</Badge>
                    </td>
                  );
                })}
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  {r.progress?.computedAt ? dateTime(r.progress.computedAt) : 'POS dashboard not opened yet'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function TargetsPage() {
  const router = useRouter();
  const [month, setMonth] = useState(null); // null = current month (from the server)
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState('set');
  const [drafts, setDrafts] = useState(() => new Map()); // companyId -> { metric: string }
  const [selected, setSelected] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const [bulk, setBulk] = useState({ metric: 'salesRevenue', value: '' });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    let cancelled = false;
    callApi(`/api/targets${month ? `?month=${month}` : ''}`)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
        if (!month) setMonth(d.month);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401) router.replace('/login');
        else setError(err.message || 'Could not load targets.');
      });
    return () => { cancelled = true; };
  }, [month, reloadKey, router]);

  // Only real differences from what is saved count as unsaved changes.
  const changed = useMemo(() => {
    if (!data) return [];
    const out = [];
    for (const [companyId, cells] of drafts) {
      const row = data.rows.find((r) => r.companyId === companyId);
      if (!row) continue;
      const diff = Object.fromEntries(Object.entries(cells).filter(([k, v]) => v !== savedText(row, k)));
      if (Object.keys(diff).length) out.push({ row, diff });
    }
    return out;
  }, [drafts, data]);
  const dirty = changed.length > 0;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const goToMonth = (m) => {
    if (dirty && !window.confirm('You have unsaved targets. Leave this month without saving?')) return;
    setDrafts(new Map());
    setSelected(new Set());
    setNotice(null);
    setData(null);
    setMonth(m);
  };

  const fillFrom = useCallback(async (factor) => {
    if (!data) return;
    const targetIds = selected.size ? selected : new Set(data.rows.map((r) => r.companyId));
    try {
      const prev = await callApi(`/api/targets?month=${shiftMonth(data.month, -1)}`);
      const fills = [];
      for (const r of prev.rows) {
        if (!targetIds.has(r.companyId) || !data.rows.some((x) => x.companyId === r.companyId)) continue;
        const cells = {};
        for (const m of data.metrics) {
          const v = r.targets?.[m.key];
          if (v != null) cells[m.key] = String(Math.round(v * factor));
        }
        if (Object.keys(cells).length) fills.push([r.companyId, cells]);
      }
      setDrafts((d) => {
        const next = new Map(d);
        for (const [id, cells] of fills) next.set(id, { ...(next.get(id) ?? {}), ...cells });
        return next;
      });
      setNotice(fills.length
        ? { text: `Filled ${fills.length} store${fills.length === 1 ? '' : 's'} from ${monthLabel(prev.month)}${factor !== 1 ? ' +10%' : ''}. Review and save.` }
        : { text: `${monthLabel(prev.month)} has no targets to copy.` });
    } catch (err) {
      setNotice({ text: err.message, bad: true });
    }
  }, [data, selected]);

  const applyBulk = () => {
    const value = cleanNumber(bulk.value);
    setDrafts((d) => {
      const next = new Map(d);
      for (const id of selected) next.set(id, { ...(next.get(id) ?? {}), [bulk.metric]: value });
      return next;
    });
  };

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const changes = changed.map(({ row, diff }) => ({
        companyId: row.companyId,
        version: row.version,
        targets: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v === '' ? null : Number(v)])),
      }));
      const res = await callApi('/api/targets', { method: 'PUT', body: { month: data.month, changes } });
      const name = (id) => data.rows.find((r) => r.companyId === id)?.name ?? `Store #${id}`;
      // Keep the drafts of stores that clashed so nothing typed is lost; drop the rest.
      setDrafts((d) => new Map([...d].filter(([id]) => res.conflicts.includes(id))));
      setNotice(res.conflicts.length
        ? { bad: true, text: `Saved ${res.saved.length} store${res.saved.length === 1 ? '' : 's'}. Not saved — someone else changed these meanwhile: ${res.conflicts.map(name).join(', ')}. Their latest values are loaded; your typed values are still shown — check them and save again.` }
        : { text: `Saved ${res.saved.length} store${res.saved.length === 1 ? '' : 's'}. Stores see the new targets within 5 minutes.` });
      setReloadKey((k) => k + 1);
    } catch (err) {
      if (err.status === 401) router.replace('/login');
      else setNotice({ text: err.message, bad: true });
    } finally {
      setSaving(false);
    }
  };

  const isPast = data && data.currentMonth && data.month < data.currentMonth;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold tracking-tight"><Target className="size-5" /> Store targets</h1>
          <p className="text-sm text-muted-foreground">Monthly targets per store. Each store sees its own progress on the POS dashboard, with what it needs per day.</p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Previous month" disabled={!month} onClick={() => goToMonth(shiftMonth(month, -1))}><ChevronLeft /></Button>
          <span className="min-w-24 text-center font-medium">{monthLabel(month)}</span>
          <Button variant="outline" size="icon" aria-label="Next month" disabled={!month} onClick={() => goToMonth(shiftMonth(month, 1))}><ChevronRight /></Button>
          {data?.currentMonth && month !== data.currentMonth && (
            <Button variant="ghost" size="sm" onClick={() => goToMonth(data.currentMonth)}>This month</Button>
          )}
        </div>
      </div>

      <div className="flex gap-2" role="tablist" aria-label="View">
        {[['set', 'Set targets'], ['progress', 'Progress']].map(([key, label]) => (
          <Button key={key} role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? 'default' : 'outline'} onClick={() => setTab(key)}>{label}</Button>
        ))}
      </div>

      {notice && <p className={`rounded-lg border px-3 py-2 text-sm ${notice.bad ? 'border-destructive/40 text-destructive' : 'bg-muted'}`} role="status">{notice.text}</p>}
      {error && <Card><CardContent className="text-sm text-destructive">{error}</CardContent></Card>}
      {!data && !error && <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>}

      {data && tab === 'set' && (
        <>
          {isPast && <p className="text-sm text-muted-foreground">{monthLabel(data.month)} is over — changes here only correct the record; stores no longer see it.</p>}
          <Card size="sm">
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-48 flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a store…" aria-label="Find a store" className="h-9 pl-8" />
                </div>
                <Button variant="outline" size="sm" onClick={() => fillFrom(1)} title="Fill from last month's targets (selected stores, or all)"><Copy /> Copy last month</Button>
                <Button variant="outline" size="sm" onClick={() => fillFrom(1.1)} title="Last month's targets plus 10% (selected stores, or all)"><Percent /> Last month +10%</Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">{selected.size ? `${selected.size} selected:` : 'Select stores to set one value for all of them.'}</span>
                {selected.size > 0 && (
                  <>
                    <select id="bulk-metric" aria-label="Target to set" value={bulk.metric} onChange={(e) => setBulk((b) => ({ ...b, metric: e.target.value }))}
                      className="h-9 rounded-md border bg-background px-2 text-sm">
                      {data.metrics.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                    </select>
                    <Input id="bulk-value" inputMode="numeric" value={bulk.value} onChange={(e) => setBulk((b) => ({ ...b, value: e.target.value }))}
                      placeholder="Value (empty clears)" aria-label="Value" className="h-9 w-44" />
                    <Button size="sm" variant="secondary" onClick={applyBulk}>Apply to {selected.size}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          <TargetGrid data={data} drafts={drafts} setDrafts={setDrafts} selected={selected} setSelected={setSelected} query={query} />

          <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
            <Button onClick={save} disabled={!dirty || saving}><Save /> {saving ? 'Saving…' : dirty ? `Save ${changed.length} store${changed.length === 1 ? '' : 's'}` : 'Saved'}</Button>
            {dirty && <Button variant="outline" onClick={() => setDrafts(new Map())} disabled={saving}><Undo2 /> Discard changes</Button>}
            <span className="text-xs text-muted-foreground">Empty or 0 removes a target; the store then doesn&apos;t see that line.</span>
          </div>

          {data.log.length > 0 && (
            <details className="rounded-lg border px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium">Change history ({data.log.length})</summary>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {data.log.map((l, i) => (
                  <li key={i} className="text-muted-foreground">
                    <span className="text-foreground">{l.store}</span> · {l.metric}: {l.from ?? '—'} → {l.to ?? 'removed'} · {l.by ?? 'unknown'} · {dateTime(l.at)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {data && tab === 'progress' && (
        <>
          <p className="text-sm text-muted-foreground">
            Numbers as each store&apos;s POS dashboard last worked them out (it refreshes every few minutes while open). Furthest behind first.
          </p>
          <ProgressTable data={data} />
        </>
      )}
    </div>
  );
}
