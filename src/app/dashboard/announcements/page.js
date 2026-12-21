'use client';

// Type a message and show it on the POS dashboard of all stores, one store
// or several. Pinned = banner; Show once = a pop-up each staff login must
// acknowledge. Each can start now or at a set time, and end at a set time
// (it then disappears from the POS on its own) or stay until turned off.
// All times are entered and shown in India time. See lib/announcements.js.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, CheckCheck, Download, Megaphone, Pencil, Play, Power, RotateCcw, Search, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { dateTime } from '@/lib/format';

const MAX_MESSAGE = 1000; // same limits as lib/announcements.js
const MAX_TITLE = 80;
const MIN_DURATION_MS = 5 * 60 * 1000;
const EMPTY_FORM = {
  title: '', message: '', priority: 'info', mode: 'pinned', allStores: true, storeIds: [],
  startMode: 'now', startsAtLocal: '', endChoice: 'none', endsAtLocal: '',
};

// <input type="datetime-local"> values are India wall-clock time ("2026-12-21T15:30"), whatever the browser's zone.
const IST_OFFSET_MS = 330 * 60 * 1000;
const toIstInput = (d) => (d ? new Date(new Date(d).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16) : '');
const fromIstInput = (v) => {
  if (!v) return null;
  const d = new Date(`${v}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "3 days", "5h 20m", "45m" — the length of a span. */
function spanLabel(ms) {
  if (ms >= DAY) {
    const days = Math.round(ms / HOUR / 24 * 10) / 10;
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  const total = Math.max(Math.round(ms / MINUTE), 1); // round once, so 5h 59.6m reads "6h", never "5h 60m"
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

// Quick end times, counted from the start (or now). "End of today" = 11:59 pm India time on the start's day.
const END_PRESETS = [
  { key: 'none', label: 'Until I turn it off' },
  { key: 'today', label: 'End of day', at: (base) => new Date(`${toIstInput(base).slice(0, 10)}T23:59:00+05:30`) },
  { key: '1d', label: '24 hours', at: (base) => new Date(base.getTime() + DAY) },
  { key: '3d', label: '3 days', at: (base) => new Date(base.getTime() + 3 * DAY) },
  { key: '7d', label: '1 week', at: (base) => new Date(base.getTime() + 7 * DAY) },
  { key: 'custom', label: 'Pick date & time' },
];

const PRIORITY_INFO = {
  info: { label: 'Info', dot: 'bg-sky-500', help: 'Everyday notice, in the brand colours.' },
  important: { label: 'Important', dot: 'bg-amber-500', help: 'Amber — stands out from everyday notices.' },
  urgent: { label: 'Urgent', dot: 'bg-red-500', help: 'Red, shown first — for things staff must act on now.' },
};

/** Same rule as statusOf in lib/announcements.js, worked out here so the list follows the clock between reloads. */
function statusOf(a, now) {
  if (!a.active) return 'off';
  if (a.startsAt && new Date(a.startsAt) > now) return 'scheduled';
  if (a.endsAt && new Date(a.endsAt) <= now) return 'ended';
  return 'live';
}

const STATUS_INFO = {
  live: { label: 'Live', className: 'bg-emerald-600 text-white' },
  scheduled: { label: 'Scheduled', className: 'bg-sky-600 text-white' },
  ended: { label: 'Ended', className: 'bg-muted text-muted-foreground' },
  off: { label: 'Off', className: 'bg-muted text-muted-foreground' },
};

/** The timing line under an announcement, e.g. "Ends 24 Dec 2026, 6:00 pm · in 2.5 days". */
function timingText(a, status, now) {
  const end = a.endsAt ? new Date(a.endsAt) : null;
  const start = a.startsAt ? new Date(a.startsAt) : null;
  if (status === 'scheduled') {
    return `Starts ${dateTime(start)} · in ${spanLabel(start - now)}${end ? ` · runs ${spanLabel(end - start)}` : ' · no end time'}`;
  }
  if (status === 'ended') return `Ended ${dateTime(end)}`;
  if (status === 'live') return end ? `Ends ${dateTime(end)} · in ${spanLabel(end - now)}` : 'No end time — stays until you turn it off';
  return end ? `End time ${dateTime(end)}` : 'No end time';
}

const MODE_INFO = {
  pinned: { label: 'Pinned', help: 'A banner on the POS dashboard until its end time, or until you turn it off.' },
  once: { label: 'Show once', help: 'A pop-up on the POS dashboard; it keeps appearing for each staff login until they press "Got it". Who acknowledged it, and when, is recorded.' },
};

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

function StorePicker({ stores, allStores, storeIds, onChange, disabled }) {
  const [query, setQuery] = useState('');
  const picked = new Set(storeIds);
  const shown = stores.filter((s) => s.name.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (id) => onChange({ allStores: false, storeIds: picked.has(id) ? storeIds.filter((x) => x !== id) : [...storeIds, id] });

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">Send to</legend>
      <div className="flex flex-wrap gap-2" aria-label="Which stores">
        <Button type="button" size="sm" variant={allStores ? 'default' : 'outline'} aria-pressed={allStores}
          onClick={() => onChange({ allStores: true, storeIds: [] })}>
          All stores
        </Button>
        <Button type="button" size="sm" variant={!allStores ? 'default' : 'outline'} aria-pressed={!allStores}
          onClick={() => onChange({ allStores: false, storeIds })}>
          Selected stores{!allStores && storeIds.length ? ` (${storeIds.length})` : ''}
        </Button>
      </div>
      {allStores ? (
        <p className="text-xs text-muted-foreground">Every store — including stores opened later.</p>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a store…" aria-label="Find a store" className="h-8 pl-8" />
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ allStores: false, storeIds: [...new Set([...storeIds, ...shown.map((s) => s.companyId)])] })}>
              Select {query ? 'shown' : 'all'}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ allStores: false, storeIds: [] })} disabled={!storeIds.length}>
              Clear
            </Button>
          </div>
          <div className="grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2">
            {shown.map((s) => (
              <label key={s.companyId} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted">
                <input type="checkbox" className="size-4 accent-primary" checked={picked.has(s.companyId)} onChange={() => toggle(s.companyId)} />
                <span className="min-w-0 break-words">{s.name}{s.isHeadOffice ? ' (Head Office)' : ''}</span>
              </label>
            ))}
            {!shown.length && <p className="px-2 py-3 text-sm text-muted-foreground">No store matches.</p>}
          </div>
          {!storeIds.length && <p className="text-xs text-destructive">Pick at least one store.</p>}
        </div>
      )}
    </fieldset>
  );
}

function AnnouncementForm({ stores, editing, onSaved, onCancel }) {
  // Remounted (key) whenever a different announcement is picked for editing.
  const [form, setForm] = useState(() => {
    if (!editing) return EMPTY_FORM;
    const later = editing.startsAt && new Date(editing.startsAt) > new Date();
    return {
      title: editing.title ?? '', message: editing.message, priority: editing.priority ?? 'info',
      mode: editing.mode, allStores: editing.allStores, storeIds: editing.storeIds,
      startMode: later ? 'later' : 'now', startsAtLocal: later ? toIstInput(editing.startsAt) : '',
      endChoice: editing.endsAt ? 'custom' : 'none', endsAtLocal: toIstInput(editing.endsAt),
    };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Re-render every 30 s so "in 3h" and the past-time checks follow the clock while the form is open.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30 * 1000);
    return () => clearInterval(t);
  }, []);

  const startsAt = form.startMode === 'later' ? fromIstInput(form.startsAtLocal) : null;
  const endsAt = form.endChoice === 'none' ? null : fromIstInput(form.endsAtLocal);
  const effectiveStart = startsAt && startsAt > now ? startsAt : now;

  // Same checks as checkTiming in lib/announcements.js, so the button explains itself before the server refuses.
  let timingError = null;
  if (form.startMode === 'later' && !startsAt) timingError = 'Pick when it should start.';
  else if (form.startMode === 'later' && startsAt <= now) timingError = 'The start time has passed — pick a later one, or "Now".';
  else if (form.endChoice !== 'none' && !endsAt) timingError = 'Pick when it should end.';
  else if (endsAt && endsAt <= now) timingError = 'The end time has already passed.';
  else if (endsAt && endsAt - effectiveStart < MIN_DURATION_MS) timingError = 'End it at least 5 minutes after it starts.';

  const pickEnd = (key) => {
    const preset = END_PRESETS.find((p) => p.key === key);
    setForm((f) => ({
      ...f,
      endChoice: key,
      endsAtLocal: preset.at ? toIstInput(preset.at(effectiveStart)) : key === 'custom' ? (f.endsAtLocal || toIstInput(new Date(effectiveStart.getTime() + DAY))) : '',
    }));
  };

  const trimmed = form.message.trim();
  const valid = trimmed.length > 0 && trimmed.length <= MAX_MESSAGE && form.title.trim().length <= MAX_TITLE
    && (form.allStores || form.storeIds.length > 0) && !timingError;

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const body = {
        title: form.title, message: form.message, priority: form.priority, mode: form.mode,
        allStores: form.allStores, storeIds: form.storeIds,
        startsAt: startsAt ? startsAt.toISOString() : null,
        endsAt: endsAt ? endsAt.toISOString() : null,
      };
      if (editing) await callApi(`/api/announcements/${editing.id}`, { method: 'PATCH', body });
      else await callApi('/api/announcements', { method: 'POST', body });
      setForm(EMPTY_FORM);
      onSaved(editing ? 'Announcement updated.' : startsAt ? `Scheduled — it appears on the POS at ${dateTime(startsAt)}.` : 'Announcement sent to the POS.');
    } catch (err) {
      setError(err.status === 401 ? 'Your session expired — sign in again.' : err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{editing ? 'Edit announcement' : 'New announcement'}</CardTitle>
        <CardDescription>
          It appears and disappears on the POS at the times you set, on its own. Edits and &ldquo;Turn off&rdquo; reach open POS dashboards within 5 minutes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="announcement-title">Title <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input
              id="announcement-title"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              maxLength={MAX_TITLE}
              placeholder="e.g. Gold rate update"
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="announcement-message">Message</Label>
            <Textarea
              id="announcement-message"
              value={form.message}
              onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
              maxLength={MAX_MESSAGE}
              rows={4}
              placeholder="e.g. New gold rate applies from 11 AM today."
              disabled={saving}
            />
            <span className="self-end text-xs text-muted-foreground">{form.message.length}/{MAX_MESSAGE}</span>
          </div>

          <fieldset className="flex flex-col gap-2" disabled={saving}>
            <legend className="mb-1 text-sm font-medium">How it shows</legend>
            <div className="flex flex-wrap gap-2">
              {Object.entries(MODE_INFO).map(([mode, info]) => (
                <Button key={mode} type="button" size="sm" variant={form.mode === mode ? 'default' : 'outline'} aria-pressed={form.mode === mode}
                  onClick={() => setForm((f) => ({ ...f, mode }))}>
                  {info.label}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{MODE_INFO[form.mode].help}</p>
          </fieldset>

          <fieldset className="flex flex-col gap-2" disabled={saving}>
            <legend className="mb-1 text-sm font-medium">Priority</legend>
            <div className="flex flex-wrap gap-2">
              {Object.entries(PRIORITY_INFO).map(([priority, info]) => (
                <Button key={priority} type="button" size="sm" variant={form.priority === priority ? 'default' : 'outline'} aria-pressed={form.priority === priority}
                  onClick={() => setForm((f) => ({ ...f, priority }))}>
                  <span className={`size-2 rounded-full ${info.dot}`} aria-hidden="true" />
                  {info.label}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{PRIORITY_INFO[form.priority].help}</p>
          </fieldset>

          <fieldset className="flex flex-col gap-3 rounded-lg border p-3" disabled={saving}>
            <legend className="px-1 text-sm font-medium">When (India time)</legend>
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">Starts</span>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant={form.startMode === 'now' ? 'default' : 'outline'} aria-pressed={form.startMode === 'now'}
                  onClick={() => setForm((f) => ({ ...f, startMode: 'now', startsAtLocal: '' }))}>
                  Now
                </Button>
                <Button type="button" size="sm" variant={form.startMode === 'later' ? 'default' : 'outline'} aria-pressed={form.startMode === 'later'}
                  onClick={() => setForm((f) => ({ ...f, startMode: 'later', startsAtLocal: f.startsAtLocal || toIstInput(new Date(Math.ceil((now.getTime() + HOUR) / HOUR) * HOUR)) }))}>
                  <CalendarClock />
                  Schedule
                </Button>
                {form.startMode === 'later' && (
                  <Input type="datetime-local" aria-label="Start date and time" className="h-8 w-auto" value={form.startsAtLocal}
                    min={toIstInput(now)} onChange={(e) => setForm((f) => ({ ...f, startsAtLocal: e.target.value }))} />
                )}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">Ends</span>
              <div className="flex flex-wrap items-center gap-2">
                {END_PRESETS.map((p) => (
                  <Button key={p.key} type="button" size="sm" variant={form.endChoice === p.key ? 'default' : 'outline'} aria-pressed={form.endChoice === p.key}
                    onClick={() => pickEnd(p.key)}>
                    {p.label}
                  </Button>
                ))}
              </div>
              {form.endChoice !== 'none' && (
                <Input type="datetime-local" aria-label="End date and time" className="h-8 w-auto self-start" value={form.endsAtLocal}
                  min={toIstInput(effectiveStart)} onChange={(e) => setForm((f) => ({ ...f, endChoice: 'custom', endsAtLocal: e.target.value }))} />
              )}
            </div>
            <p className={`text-xs ${timingError ? 'text-destructive' : 'text-muted-foreground'}`} role={timingError ? 'alert' : undefined}>
              {timingError ?? <>
                Shows {startsAt ? <>from <strong className="font-medium text-foreground">{dateTime(startsAt)}</strong></> : 'straight away'}
                {endsAt
                  ? <> until <strong className="font-medium text-foreground">{dateTime(endsAt)}</strong> ({spanLabel(endsAt - effectiveStart)}), then disappears from the POS on its own.</>
                  : ' until you turn it off.'}
              </>}
            </p>
          </fieldset>

          <StorePicker
            stores={stores}
            allStores={form.allStores}
            storeIds={form.storeIds}
            disabled={saving}
            onChange={(next) => setForm((f) => ({ ...f, ...next }))}
          />

          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!valid || saving}>
              <Megaphone />
              {saving ? 'Saving…' : editing ? 'Save changes' : startsAt ? 'Schedule' : 'Send to POS'}
            </Button>
            {editing && <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>}
          </div>
          {editing?.mode === 'once' && (
            <p className="text-xs text-muted-foreground">Changing the title or message shows it again to staff who already closed it.</p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function AnnouncementRow({ a, now, busy, onAction, onEdit, onAcks }) {
  const status = statusOf(a, now);
  const priority = PRIORITY_INFO[a.priority] ?? PRIORITY_INFO.info;
  const showing = status === 'live';
  return (
    <Card size="sm" className={showing || status === 'scheduled' ? '' : 'opacity-75'}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className={STATUS_INFO[status].className}>{STATUS_INFO[status].label}</Badge>
          <Badge variant="outline" className="gap-1.5">
            <span className={`size-2 rounded-full ${priority.dot}`} aria-hidden="true" />
            {priority.label}
          </Badge>
          <Badge variant="secondary">{MODE_INFO[a.mode]?.label ?? a.mode}</Badge>
          <span className="text-xs text-muted-foreground">{a.stores || '—'}</span>
        </div>
        <div className="flex flex-col gap-1">
          {a.title && <p className="font-semibold break-words">{a.title}</p>}
          <p className="whitespace-pre-wrap break-words text-sm">{a.message}</p>
        </div>
        <p className="flex items-center gap-1.5 text-xs font-medium text-foreground/80">
          <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
          {timingText(a, status, now)}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {dateTime(a.createdAt)}{a.createdBy ? ` · ${a.createdBy}` : ''}
            {a.updatedAt && a.updatedAt !== a.createdAt ? ` · edited ${dateTime(a.updatedAt)}` : ''}
            {a.mode === 'once' ? ` · acknowledged by ${a.seenBy} login${a.seenBy === 1 ? '' : 's'}` : ''}
            {a.mode === 'once' && a.shownNotAcknowledged ? ` · ${a.shownNotAcknowledged} shown, not acknowledged yet` : ''}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {a.mode === 'once' && status !== 'scheduled' && (
              <Button size="sm" variant="outline" onClick={() => onAcks(a)}>
                <CheckCheck />
                Acknowledgements
              </Button>
            )}
            {status === 'scheduled' && (
              <Button size="sm" variant="outline" disabled={busy} title="Show it on the POS now instead of at the scheduled time"
                onClick={() => onAction(a, { startsAt: null }, 'Started — it shows on the POS now.')}>
                <Play />
                Start now
              </Button>
            )}
            {(showing || status === 'scheduled') && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onAction(a, { active: false }, 'Turned off.')}>
                <Power />
                Turn off
              </Button>
            )}
            {/* An "off" one whose end time has passed can't come back on as it is — Edit to give it a later end. */}
            {status === 'off' && !(a.endsAt && new Date(a.endsAt) <= now) && (
              <Button size="sm" disabled={busy} onClick={() => onAction(a, { active: true }, 'Turned on.')}>
                <Power />
                Turn on
              </Button>
            )}
            {a.mode === 'once' && showing && (
              <Button size="sm" variant="outline" disabled={busy} title="Show it again to every staff login, including those who closed it"
                onClick={() => onAction(a, { resend: true }, 'Sent again to every login.')}>
                <RotateCcw />
                Send again
              </Button>
            )}
            <Button size="sm" variant={status === 'ended' ? 'default' : 'outline'} disabled={busy} onClick={() => onEdit(a)}
              title={status === 'ended' ? 'Give it a later end time to show it again' : undefined}>
              <Pencil />
              {status === 'ended' ? 'Edit / extend' : 'Edit'}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} className="text-destructive" onClick={() => onAction(a, 'delete', 'Deleted.')}>
              <Trash2 />
              Delete
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

const STORE_STATUS = {
  acknowledged: { label: 'Acknowledged', variant: 'default' },
  shown: { label: 'Shown, not acknowledged', variant: 'secondary' },
  not_seen: { label: 'Not seen yet', variant: 'outline' },
};

const csvCell = (v) => {
  const t = v == null ? '' : String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** Every login's record as a CSV — kept by head office as proof of who acknowledged what, and when. */
function downloadCsv(report) {
  const head = ['Store', 'Login', 'First shown', 'Times shown', 'Acknowledged ("Got it")', 'Device', 'IP'];
  const lines = report.rows.map((r) => [
    r.store, r.username, r.shownAt ? dateTime(r.shownAt) : (r.beforeTracking ? 'not tracked' : ''), r.timesShown ?? '',
    r.acknowledgedAt ? dateTime(r.acknowledgedAt) : 'Not acknowledged', r.device ?? '', r.ip ?? '',
  ]);
  for (const s of report.stores.filter((x) => x.status === 'not_seen')) lines.push([s.store, '', '', '', 'Not seen by anyone', '', '']);
  const csv = [head, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `announcement-acknowledgements-${report.id}-v${report.revision}.csv` });
  link.click();
  URL.revokeObjectURL(url);
}

function AcknowledgementsDialog({ announcement, onClose }) {
  const [revision, setRevision] = useState(null);
  const [state, setState] = useState({ key: null, report: null, error: null });
  const id = announcement?.id ?? null;
  const key = id ? `${id}:${revision ?? 'current'}` : null;

  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    callApi(`/api/announcements/${id}${revision ? `?revision=${revision}` : ''}`)
      .then((report) => { if (!cancelled) setState({ key, report, error: null }); })
      .catch((err) => { if (!cancelled) setState({ key, report: null, error: err.message }); });
    return () => { cancelled = true; };
  }, [id, revision, key]);

  const report = state.key === key ? state.report : null;
  const error = state.key === key ? state.error : null;
  const close = () => { setRevision(null); onClose(); };

  return (
    <Dialog open={!!announcement} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Acknowledgements</DialogTitle>
          <DialogDescription className="line-clamp-2 whitespace-pre-wrap">{announcement?.message}</DialogDescription>
        </DialogHeader>

        {error && <p className="text-sm text-destructive">{error}</p>}
        {!report && !error && <Skeleton className="h-40 w-full" />}

        {report && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge>{report.totals.storesAcknowledged} of {report.totals.storesTargeted} stores acknowledged</Badge>
                <Badge variant="secondary">{report.totals.loginsAcknowledged} logins acknowledged</Badge>
                {report.totals.loginsNotAcknowledged > 0 && <Badge variant="outline">{report.totals.loginsNotAcknowledged} shown, not acknowledged</Badge>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {report.currentRevision > 1 && (
                  <Select value={String(report.revision)} onValueChange={(v) => setRevision(Number(v))}>
                    <SelectTrigger size="sm" className="w-44" aria-label="Version"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: report.currentRevision }, (_, i) => report.currentRevision - i).map((r) => (
                        <SelectItem key={r} value={String(r)}>Version {r}{r === report.currentRevision ? ' (current)' : ''}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Button size="sm" variant="outline" onClick={() => downloadCsv(report)}><Download />Download CSV</Button>
              </div>
            </div>
            {report.revision !== report.currentRevision && (
              <p className="text-xs text-muted-foreground">Showing an earlier version. The message above is the current text; it was edited or sent again after this version.</p>
            )}

            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">By store</h3>
              <Table>
                <TableHeader>
                  <TableRow><TableHead>Store</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Logins acknowledged</TableHead><TableHead>First acknowledged</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {report.stores.map((s) => (
                    <TableRow key={s.companyId}>
                      <TableCell>{s.store}{s.notTargeted ? <span className="text-xs text-muted-foreground"> (no longer targeted)</span> : null}</TableCell>
                      <TableCell><Badge variant={STORE_STATUS[s.status].variant}>{STORE_STATUS[s.status].label}</Badge></TableCell>
                      <TableCell className="text-right tabular-nums">{s.acknowledged}{s.notAcknowledged ? <span className="text-muted-foreground"> (+{s.notAcknowledged} pending)</span> : null}</TableCell>
                      <TableCell>{s.firstAcknowledgedAt ? dateTime(s.firstAcknowledgedAt) : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">By login</h3>
              {report.rows.length ? (
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Store</TableHead><TableHead>Login</TableHead><TableHead>First shown</TableHead><TableHead>Acknowledged</TableHead><TableHead>Device</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.rows.map((r) => (
                      <TableRow key={`${r.username}:${r.companyId}`}>
                        <TableCell>{r.store}</TableCell>
                        <TableCell className="font-medium">{r.username}</TableCell>
                        <TableCell>
                          {r.shownAt ? dateTime(r.shownAt) : <span className="text-muted-foreground">{r.beforeTracking ? 'Not tracked' : '—'}</span>}
                          {r.timesShown > 1 ? <span className="text-xs text-muted-foreground"> · {r.timesShown}×</span> : null}
                        </TableCell>
                        <TableCell>{r.acknowledgedAt ? dateTime(r.acknowledgedAt) : <Badge variant="outline">Not yet</Badge>}</TableCell>
                        <TableCell className="text-muted-foreground">{r.device ?? '—'}{r.ip ? <span className="block text-xs">{r.ip}</span> : null}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <p className="text-sm text-muted-foreground">No POS login has seen it yet.</p>}
              <p className="text-xs text-muted-foreground">
                One row per POS login, with the store it was signed in to. The pop-up can only be closed with &ldquo;Got it&rdquo;, so &ldquo;Acknowledged&rdquo; means that login pressed it at that time.
                Records made before tracking started show only when it was closed.
              </p>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function AnnouncementsPage() {
  const router = useRouter();
  const [rows, setRows] = useState(null);
  const [stores, setStores] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [acksFor, setAcksFor] = useState(null);

  // Bumping reloadKey re-fetches; the cancelled flag drops a stale response.
  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([callApi('/api/announcements'), callApi('/api/stores')])
      .then(([a, s]) => {
        if (cancelled) return;
        setRows(a.rows ?? []);
        setStores(s.rows ?? []);
        setLoadError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401) router.replace('/login');
        else setLoadError('Failed to load announcements.');
      });
    return () => { cancelled = true; };
  }, [reloadKey, router]);

  const flash = (text) => {
    setNotice(text);
    setTimeout(() => setNotice((n) => (n === text ? null : n)), 4000);
  };

  const onAction = async (a, change, done) => {
    if (change === 'delete' && !window.confirm('Delete this announcement? It disappears from every POS.')) return;
    setBusyId(a.id);
    try {
      if (change === 'delete') await callApi(`/api/announcements/${a.id}`, { method: 'DELETE' });
      else await callApi(`/api/announcements/${a.id}`, { method: 'PATCH', body: change });
      if (editing?.id === a.id && change === 'delete') setEditing(null);
      flash(done);
      load();
    } catch (err) {
      if (err.status === 401) router.replace('/login');
      else flash(err.message);
    } finally {
      setBusyId(null);
    }
  };

  // The list follows the clock: one scheduled to start or end moves section without a reload.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30 * 1000);
    return () => clearInterval(t);
  }, []);

  const groups = useMemo(() => {
    const out = { live: [], scheduled: [], past: [] };
    for (const r of rows ?? []) {
      const status = statusOf(r, now);
      if (status === 'live') out.live.push(r);
      else if (status === 'scheduled') out.scheduled.push(r);
      else out.past.push(r);
    }
    out.scheduled.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
    return out;
  }, [rows, now]);

  const renderRow = (a) => (
    <AnnouncementRow key={a.id} a={a} now={now} busy={busyId === a.id} onAction={onAction} onAcks={setAcksFor}
      onEdit={(row) => { setEditing(row); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="mb-1 text-xl font-semibold tracking-tight">Announcements</h1>
        <p className="text-sm text-muted-foreground">
          Type anything to show on the POS dashboard — to all stores, one store or several.
        </p>
      </div>

      {notice && <p className="rounded-lg border bg-muted px-3 py-2 text-sm" role="status">{notice}</p>}

      <AnnouncementForm
        key={editing?.id ?? 'new'}
        stores={stores}
        editing={editing}
        onCancel={() => setEditing(null)}
        onSaved={(text) => { setEditing(null); flash(text); load(); }}
      />

      {loadError && <Card><CardContent className="text-sm text-destructive">{loadError}</CardContent></Card>}
      {rows === null && !loadError && (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
          {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      )}

      {rows !== null && (
        <>
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">Live on the POS ({groups.live.length})</h2>
            {groups.live.length ? groups.live.map(renderRow) : <p className="text-sm text-muted-foreground">Nothing is showing on the POS right now.</p>}
          </section>
          {groups.scheduled.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">Scheduled ({groups.scheduled.length})</h2>
              {groups.scheduled.map(renderRow)}
            </section>
          )}
          {groups.past.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">Ended or turned off ({groups.past.length})</h2>
              {groups.past.map(renderRow)}
            </section>
          )}
        </>
      )}

      <AcknowledgementsDialog announcement={acksFor} onClose={() => setAcksFor(null)} />
    </div>
  );
}
