'use client';

// Head-office follow-up lists: pick a reason (carts, wishlists, walk-ins, lapsed buyers), preview who would be
// called and why others were left out, send it to the stores, then follow each list's results per store and JC.
// Stores work the lists on the POS (Head office follow-ups page) with the call log they already use.
// See lib/followUps/*.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Eye, ListChecks, Plus, Send } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { dateTime } from '@/lib/format';

const REASONS = [
  { key: 'cart', label: 'Cart left without buying', help: 'Open carts, carts cleared with no sale, and items removed from a cart in these dates.' },
  { key: 'wishlist', label: 'Wishlist, no purchase', help: 'Customers who wishlisted something in these dates and haven’t bought since.' },
  { key: 'walkin', label: "Walked in, didn't buy", help: 'Walk-ins in these dates with no bill since, at any store.' },
  { key: 'lapsed', label: 'Lapsed buyers', help: 'Buyers whose last purchase was this many days ago or more (up to 2 years).' },
];
const EXCLUDED = {
  noMobile: 'No usable mobile number', bought: 'Bought since', recentlyCalled: 'Called in the last 7 days',
  wrongNumber: 'Last call: wrong number', alreadyListed: 'Already on an open list', otherStore: 'Belongs to a store not picked',
  notLive: 'Test (UAT) record', headOffice: 'Head Office customers (pick Head Office to include)',
};
const STATUS = {
  to_call: { label: 'To call', variant: 'outline' },
  retry: { label: 'Try again', variant: 'outline' },
  in_progress: { label: 'In progress', variant: 'secondary' },
  converted: { label: 'Converted', variant: 'default' },
  closed: { label: 'Closed', variant: 'outline' },
};

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const localDay = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shortDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—');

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

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function ResultsTable({ rows, first }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-170 text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{first}</th>
            <th className="px-3 py-2 text-right font-medium">Sent</th>
            <th className="px-3 py-2 text-right font-medium">Called</th>
            <th className="px-3 py-2 text-right font-medium">Reached</th>
            <th className="px-3 py-2 text-right font-medium">Visits booked</th>
            <th className="px-3 py-2 text-right font-medium">Converted</th>
            <th className="px-3 py-2 text-right font-medium">Still to call</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t">
              <td className="px-3 py-2 font-medium">{r.name}{r.badge}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.sent}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.called} <span className="text-muted-foreground">({pct(r.called, r.sent)})</span></td>
              <td className="px-3 py-2 text-right tabular-nums">{r.reached}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.visits}</td>
              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{r.converted}{r.convertedAmount ? <span className="text-muted-foreground"> · {inr(r.convertedAmount)}</span> : null}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.pending}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Overview({ onOpen, onNew }) {
  const router = useRouter();
  const [lists, setLists] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    callApi('/api/follow-ups')
      .then((d) => { if (!cancelled) setLists(d.lists); })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401) router.replace('/login');
        else setError(err.message);
      });
    return () => { cancelled = true; };
  }, [router]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold tracking-tight"><ListChecks className="size-5" /> Follow-ups</h1>
          <p className="text-sm text-muted-foreground">Call lists sent to stores. Stores call from the POS; results update from their call logs and bills.</p>
        </div>
        <Button onClick={onNew}><Plus /> New list</Button>
      </div>
      {error && <Card><CardContent className="text-sm text-destructive">{error}</CardContent></Card>}
      {!lists && !error && <div className="flex flex-col gap-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14 w-full" />)}</div>}
      {lists && !lists.length && <Card><CardContent className="text-sm text-muted-foreground">No lists yet. Start with <strong>New list</strong>.</CardContent></Card>}
      {lists && lists.length > 0 && (
        <ResultsTable
          first="List"
          rows={lists.map((l) => ({
            ...l,
            key: l.id,
            name: (
              <button type="button" className="text-left hover:underline" onClick={() => onOpen(l.id)}>
                {l.title}
                <span className="block text-xs font-normal text-muted-foreground">
                  {l.reasonLabel} · {l.storeCount} store{l.storeCount === 1 ? '' : 's'} · due {shortDate(l.dueDate)} · {l.createdBy}
                </span>
              </button>
            ),
            badge: l.status === 'closed'
              ? <Badge variant="outline" className="ml-2">Closed</Badge>
              : l.overdue ? <Badge variant="destructive" className="ml-2">Overdue</Badge> : null,
          }))}
        />
      )}
    </div>
  );
}

function NewList({ stores, onBack, onCreated }) {
  const [form, setForm] = useState({ reason: 'cart', from: localDay(-7), to: localDay(0), lapsedDays: 90, allStores: true, storeIds: [] });
  const [preview, setPreview] = useState(null);
  const [excluded, setExcluded] = useState(() => new Set());
  const [send, setSend] = useState({ title: '', note: '', dueDate: localDay(3), assignTo: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const params = () => ({
    reason: form.reason, from: form.from, to: form.to, lapsedDays: Number(form.lapsedDays),
    storeIds: form.allStores ? null : form.storeIds,
  });
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setPreview(null); };

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await callApi('/api/follow-ups/preview', { method: 'POST', body: params() }));
      setExcluded(new Set());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const sendCount = preview
    ? preview.rows.filter((r) => !excluded.has(r.mobileKey)).length + (send.assignTo ? preview.unassigned.filter((r) => !excluded.has(r.mobileKey)).length : 0)
    : 0;

  const submit = async () => {
    if (!preview || !sendCount || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await callApi('/api/follow-ups', {
        method: 'POST',
        body: { ...params(), title: send.title, note: send.note, dueDate: send.dueDate, excludeKeys: [...excluded], assignUnassignedTo: send.assignTo || null },
      });
      onCreated(res.id, `Sent ${res.itemCount} customers to ${res.storeCount} store${res.storeCount === 1 ? '' : 's'}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const reason = REASONS.find((r) => r.key === form.reason);
  const toggle = (key) => setExcluded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const excludedTotal = preview ? Object.values(preview.excluded).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft /> All lists</Button>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">New follow-up list</h1>
      </div>

      <Card>
        <CardHeader><CardTitle>Who to call</CardTitle><CardDescription>{reason.help}</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {REASONS.map((r) => (
              <Button key={r.key} type="button" size="sm" variant={form.reason === r.key ? 'default' : 'outline'} aria-pressed={form.reason === r.key} onClick={() => set({ reason: r.key })}>{r.label}</Button>
            ))}
          </div>
          {form.reason === 'lapsed' ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lapsed-days">No purchase for at least (days)</Label>
              <Input id="lapsed-days" type="number" min={30} max={720} value={form.lapsedDays} onChange={(e) => set({ lapsedDays: e.target.value })} className="w-32" />
            </div>
          ) : (
            <div className="flex flex-wrap gap-4">
              <div className="flex flex-col gap-1.5"><Label htmlFor="from">From</Label><Input id="from" type="date" value={form.from} max={form.to} onChange={(e) => set({ from: e.target.value })} className="w-44" /></div>
              <div className="flex flex-col gap-1.5"><Label htmlFor="to">To</Label><Input id="to" type="date" value={form.to} max={localDay(0)} onChange={(e) => set({ to: e.target.value })} className="w-44" /></div>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Stores</span>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant={form.allStores ? 'default' : 'outline'} onClick={() => set({ allStores: true, storeIds: [] })}>All stores (not Head Office)</Button>
              <Button type="button" size="sm" variant={!form.allStores ? 'default' : 'outline'} onClick={() => set({ allStores: false })}>Selected stores{!form.allStores && form.storeIds.length ? ` (${form.storeIds.length})` : ''}</Button>
            </div>
            {!form.allStores && (
              <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
                {stores.filter((s) => !s.isHeadOffice).map((s) => (
                  <label key={s.companyId} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted">
                    <input type="checkbox" className="size-4 accent-primary" checked={form.storeIds.includes(s.companyId)}
                      onChange={() => set({ storeIds: form.storeIds.includes(s.companyId) ? form.storeIds.filter((x) => x !== s.companyId) : [...form.storeIds, s.companyId] })} />
                    {s.name}
                  </label>
                ))}
              </div>
            )}
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <Button className="w-fit" onClick={runPreview} disabled={busy || (!form.allStores && !form.storeIds.length)}><Eye /> {busy && !preview ? 'Working…' : 'Preview'}</Button>
        </CardContent>
      </Card>

      {preview && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{preview.rows.length} customer{preview.rows.length === 1 ? '' : 's'} to call{preview.truncated ? ' (first 2,000)' : ''}</CardTitle>
              <CardDescription>
                {preview.perStore.map((s) => `${s.store}: ${s.count}`).join(' · ') || 'No store has anyone to call.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {excludedTotal > 0 && (
                <p className="text-sm text-muted-foreground">
                  Left out: {Object.entries(preview.excluded).filter(([, n]) => n).map(([k, n]) => `${EXCLUDED[k] ?? k} ${n}`).join(' · ')}
                </p>
              )}
              {preview.unassigned.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3 text-sm">
                  <span>{preview.unassigned.length} customer{preview.unassigned.length === 1 ? ' has' : 's have'} no store on record. Send them to</span>
                  <select aria-label="Store for customers with no store" value={send.assignTo} onChange={(e) => setSend((s) => ({ ...s, assignTo: e.target.value }))} className="h-9 rounded-md border bg-background px-2 text-sm">
                    <option value="">— don&apos;t send them —</option>
                    {stores.filter((s) => !s.isHeadOffice).map((s) => <option key={s.companyId} value={s.companyId}>{s.name}</option>)}
                  </select>
                </div>
              )}
              <div className="max-h-112 overflow-auto rounded-lg border">
                <table className="w-full min-w-170 text-sm">
                  <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                    <tr><th className="w-10 px-3 py-2">Send</th><th className="px-3 py-2 font-medium">Customer</th><th className="px-3 py-2 font-medium">Store</th><th className="px-3 py-2 font-medium">Why</th></tr>
                  </thead>
                  <tbody>
                    {[...preview.rows, ...(send.assignTo ? preview.unassigned : [])].map((r) => (
                      <tr key={r.mobileKey} className={`border-t align-top ${excluded.has(r.mobileKey) ? 'opacity-50' : ''}`}>
                        <td className="px-3 py-2"><input type="checkbox" className="size-4 accent-primary" aria-label={`Send ${r.customerName ?? r.mobileKey}`} checked={!excluded.has(r.mobileKey)} onChange={() => toggle(r.mobileKey)} /></td>
                        <td className="px-3 py-2"><div className="font-medium">{r.customerName ?? 'Customer'}</div><div className="text-xs text-muted-foreground tabular-nums">{r.mobileKey}</div></td>
                        <td className="px-3 py-2 whitespace-nowrap">{r.store ?? stores.find((s) => String(s.companyId) === send.assignTo)?.name}</td>
                        <td className="px-3 py-2 text-muted-foreground">{r.reasonText}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Send to the stores</CardTitle><CardDescription>Stores see this list on the POS within 5 minutes, with your note above it.</CardDescription></CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="list-title">List name</Label>
                <Input id="list-title" value={send.title} maxLength={120} placeholder={reason.label} onChange={(e) => setSend((s) => ({ ...s, title: e.target.value }))} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="list-note">Note for the staff calling (offer, what to say)</Label>
                <Textarea id="list-note" rows={3} maxLength={1000} value={send.note} placeholder="e.g. Offer 10% off making charges on these pieces until Sunday." onChange={(e) => setSend((s) => ({ ...s, note: e.target.value }))} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="list-due">Call everyone by</Label>
                <Input id="list-due" type="date" min={localDay(0)} value={send.dueDate} onChange={(e) => setSend((s) => ({ ...s, dueDate: e.target.value }))} className="w-44" />
              </div>
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              <Button className="w-fit" onClick={submit} disabled={busy || !sendCount || !send.dueDate}><Send /> {busy ? 'Sending…' : `Send ${sendCount} customer${sendCount === 1 ? '' : 's'}`}</Button>
              <p className="text-xs text-muted-foreground">The list is worked out again when you send, so anyone who bought or was called a moment ago is left out.</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Detail({ id, onBack, notice }) {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    callApi(`/api/follow-ups/${id}`)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401) router.replace('/login');
        else setError(err.message);
      });
    return () => { cancelled = true; };
  }, [id, reloadKey, router]);

  const items = useMemo(() => (data?.items ?? []).filter((i) => filter === 'all' || i.status === filter), [data, filter]);

  const setStatus = async (status) => {
    if (status === 'closed' && !window.confirm('Close this list? Stores stop seeing it; results stay here.')) return;
    setBusy(true);
    try {
      await callApi(`/api/follow-ups/${id}`, { method: 'PATCH', body: { status } });
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="flex flex-col gap-3"><Button variant="ghost" size="sm" className="w-fit" onClick={onBack}><ArrowLeft /> All lists</Button><p className="text-sm text-destructive">{error}</p></div>;
  if (!data) return <div className="flex flex-col gap-2">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14 w-full" />)}</div>;

  const t = data.totals;
  const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, data.items.filter((i) => i.status === k).length]));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft /> All lists</Button>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{data.title} {data.status === 'closed' && <Badge variant="outline">Closed</Badge>}</h1>
            <p className="text-sm text-muted-foreground">{data.reasonLabel} · sent {dateTime(data.createdAt)} by {data.createdBy} · call by {shortDate(data.dueDate)}</p>
          </div>
          {data.status === 'active'
            ? <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus('closed')}>Close list</Button>
            : <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus('active')}>Reopen list</Button>}
        </div>
      </div>
      {notice && <p className="rounded-lg border bg-muted px-3 py-2 text-sm" role="status">{notice}</p>}
      {data.note && <p className="whitespace-pre-wrap rounded-lg border-l-4 border-primary bg-primary/5 px-3 py-2 text-sm">{data.note}</p>}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Sent" value={t.sent} />
        <Stat label="Called" value={t.called} sub={pct(t.called, t.sent)} />
        <Stat label="Reached" value={t.reached} sub={pct(t.reached, t.called)} />
        <Stat label="Visits booked" value={t.visits} />
        <Stat label="Converted" value={t.converted} sub={t.convertedAmount ? inr(t.convertedAmount) : null} />
        <Stat label="Still to call" value={t.pending} />
      </div>
      <p className="text-xs text-muted-foreground">Converted = bought at any store within {data.convertDays} days of the list being sent.</p>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">By store</h2>
        <ResultsTable first="Store" rows={data.stores.map((s) => ({ ...s, key: s.companyId, name: s.store }))} />
      </section>

      {data.jcs.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">By JC (who logged the calls)</h2>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-120 text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2 font-medium">JC</th><th className="px-3 py-2 font-medium">Store</th><th className="px-3 py-2 text-right font-medium">Calls</th><th className="px-3 py-2 text-right font-medium">Customers</th><th className="px-3 py-2 text-right font-medium">Converted</th></tr>
              </thead>
              <tbody>
                {data.jcs.map((j) => (
                  <tr key={`${j.store}|${j.jc}`} className="border-t"><td className="px-3 py-2 font-medium">{j.jc}</td><td className="px-3 py-2">{j.store}</td><td className="px-3 py-2 text-right tabular-nums">{j.calls}</td><td className="px-3 py-2 text-right tabular-nums">{j.customers}</td><td className="px-3 py-2 text-right tabular-nums">{j.converted}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-2 text-sm font-semibold">Customers</h2>
          {[['all', `All ${data.items.length}`], ...Object.entries(STATUS).map(([k, s]) => [k, `${s.label} ${counts[k]}`])].map(([k, label]) => (
            <Button key={k} size="sm" variant={filter === k ? 'default' : 'outline'} onClick={() => setFilter(k)}>{label}</Button>
          ))}
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-190 text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 font-medium">Customer</th><th className="px-3 py-2 font-medium">Store</th><th className="px-3 py-2 font-medium">Why</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Last call</th></tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="border-t align-top">
                  <td className="px-3 py-2"><div className="font-medium">{i.customerName ?? 'Customer'}</div><div className="text-xs text-muted-foreground tabular-nums">{i.mobileKey}</div></td>
                  <td className="px-3 py-2 whitespace-nowrap">{i.store}</td>
                  <td className="px-3 py-2 text-muted-foreground">{i.reasonText}</td>
                  <td className="px-3 py-2"><Badge variant={STATUS[i.status]?.variant ?? 'outline'}>{STATUS[i.status]?.label ?? i.status}</Badge><div className="mt-1 text-xs text-muted-foreground">{i.detail}{i.convertedAmount ? ` · ${inr(i.convertedAmount)}` : ''}</div></td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{i.lastCallAt ? <>{dateTime(i.lastCallAt)}<br />{i.lastJc ?? ''} · {i.calls} call{i.calls === 1 ? '' : 's'}</> : '—'}</td>
                </tr>
              ))}
              {!items.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">Nobody in this group.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function FollowUpsPage() {
  const router = useRouter();
  const [view, setView] = useState({ mode: 'list' });
  const [stores, setStores] = useState([]);

  useEffect(() => {
    callApi('/api/stores').then((d) => setStores(d.rows ?? [])).catch((err) => { if (err.status === 401) router.replace('/login'); });
  }, [router]);

  const open = useCallback((id, notice = null) => { setView({ mode: 'detail', id, notice }); window.scrollTo({ top: 0 }); }, []);

  if (view.mode === 'new') return <NewList stores={stores} onBack={() => setView({ mode: 'list' })} onCreated={open} />;
  if (view.mode === 'detail') return <Detail key={view.id} id={view.id} notice={view.notice} onBack={() => setView({ mode: 'list' })} />;
  return <Overview onOpen={(id) => open(id)} onNew={() => setView({ mode: 'new' })} />;
}
