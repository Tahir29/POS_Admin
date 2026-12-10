'use client';

// Type a message and show it on the POS dashboard of all stores, one store
// or several. Pinned = banner until turned off here; Show once = a toast each
// staff login sees once. See lib/announcements.js.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Megaphone, Pencil, Power, RotateCcw, Search, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { dateTime } from '@/lib/format';

const MAX_MESSAGE = 1000; // same limit as lib/announcements.js
const EMPTY_FORM = { message: '', mode: 'pinned', allStores: true, storeIds: [] };

const MODE_INFO = {
  pinned: { label: 'Pinned', help: 'Stays on the POS dashboard until you turn it off.' },
  once: { label: 'Show once', help: 'A pop-up on the POS dashboard; each staff login sees it until they close it.' },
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
  const [form, setForm] = useState(() => (editing
    ? { message: editing.message, mode: editing.mode, allStores: editing.allStores, storeIds: editing.storeIds }
    : EMPTY_FORM));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const trimmed = form.message.trim();
  const valid = trimmed.length > 0 && trimmed.length <= MAX_MESSAGE && (form.allStores || form.storeIds.length > 0);

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const body = { message: form.message, mode: form.mode, allStores: form.allStores, storeIds: form.storeIds };
      if (editing) await callApi(`/api/announcements/${editing.id}`, { method: 'PATCH', body });
      else await callApi('/api/announcements', { method: 'POST', body });
      setForm(EMPTY_FORM);
      onSaved(editing ? 'Announcement updated.' : 'Announcement sent to the POS.');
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
          Shows on the POS dashboard of the stores you pick within 5 minutes — no POS reload needed.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-5">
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
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Send to POS'}
            </Button>
            {editing && <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>}
          </div>
          {editing?.mode === 'once' && (
            <p className="text-xs text-muted-foreground">Changing the text shows it again to staff who already closed it.</p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function AnnouncementRow({ a, busy, onAction, onEdit }) {
  return (
    <Card size="sm" className={a.active ? '' : 'opacity-70'}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={a.active ? 'default' : 'outline'}>{a.active ? 'On' : 'Off'}</Badge>
          <Badge variant="secondary">{MODE_INFO[a.mode]?.label ?? a.mode}</Badge>
          <span className="text-xs text-muted-foreground">{a.stores || '—'}</span>
        </div>
        <p className="whitespace-pre-wrap break-words text-sm">{a.message}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {dateTime(a.createdAt)}{a.createdBy ? ` · ${a.createdBy}` : ''}
            {a.updatedAt && a.updatedAt !== a.createdAt ? ` · edited ${dateTime(a.updatedAt)}` : ''}
            {a.mode === 'once' ? ` · closed by ${a.seenBy} staff login${a.seenBy === 1 ? '' : 's'}` : ''}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={a.active ? 'outline' : 'default'} disabled={busy} onClick={() => onAction(a, { active: !a.active }, a.active ? 'Turned off.' : 'Turned on.')}>
              <Power />
              {a.active ? 'Turn off' : 'Turn on'}
            </Button>
            {a.mode === 'once' && (
              <Button size="sm" variant="outline" disabled={busy} title="Show it again to every staff login, including those who closed it"
                onClick={() => onAction(a, { resend: true }, 'Sent again to every login.')}>
                <RotateCcw />
                Send again
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onEdit(a)}>
              <Pencil />
              Edit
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

export default function AnnouncementsPage() {
  const router = useRouter();
  const [rows, setRows] = useState(null);
  const [stores, setStores] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);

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

  const [active, inactive] = useMemo(
    () => [(rows ?? []).filter((r) => r.active), (rows ?? []).filter((r) => !r.active)],
    [rows],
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
            <h2 className="text-sm font-semibold">Live on the POS ({active.length})</h2>
            {active.length ? active.map((a) => (
              <AnnouncementRow key={a.id} a={a} busy={busyId === a.id} onAction={onAction}
                onEdit={(row) => { setEditing(row); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
            )) : <p className="text-sm text-muted-foreground">Nothing is showing on the POS right now.</p>}
          </section>
          {inactive.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">Turned off ({inactive.length})</h2>
              {inactive.map((a) => (
                <AnnouncementRow key={a.id} a={a} busy={busyId === a.id} onAction={onAction}
                  onEdit={(row) => { setEditing(row); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
