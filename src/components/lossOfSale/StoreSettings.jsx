'use client';

// Master switch + one row per store: its own switch, its Google Form link, and the form's connection (script).
// What the POS does with these is described in lib/lossOfSale.js.

import { useMemo, useState } from 'react';
import {
  CircleCheck, CircleDashed, CircleOff, ExternalLink, Link2, Plug, Power, Save, Search, Store, TriangleAlert,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { dateTime } from '@/lib/format';
import { callApi } from './api';
import ScriptDialog from './ScriptDialog';

/** What a store's POS does right now. */
function statusOf(store, masterOn) {
  if (!store.formUrl) return 'nolink';
  if (!store.enabled) return 'off';
  return masterOn ? 'live' : 'waiting';
}

const STATUS = {
  live: { label: 'Live', icon: CircleCheck, className: 'bg-emerald-600 text-white', help: 'Asks "Did the sale happen?" at every customer logout.' },
  waiting: { label: 'Waiting for master', icon: CircleDashed, className: 'bg-amber-500 text-white', help: 'On for this store, but the master switch is off.' },
  off: { label: 'Off', icon: CircleOff, className: 'bg-muted text-muted-foreground', help: 'Shows the usual feedback prompt.' },
  nolink: { label: 'No form link', icon: Link2, className: 'bg-muted text-muted-foreground', help: 'Add the store\'s Google Form link to turn it on.' },
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'off', label: 'Off' },
  { key: 'nolink', label: 'No link' },
];

export function MasterCard({ settings, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const on = settings.master.enabled;
  const withLink = settings.stores.filter((s) => s.formUrl);
  const storeOn = settings.stores.filter((s) => s.enabled && s.formUrl).length;

  const toggle = async (next) => {
    setBusy(true);
    setError(null);
    try {
      await callApi('/api/loss-of-sale/settings', { method: 'PATCH', body: { master: next } });
      await onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className={on ? 'ring-emerald-600/40' : undefined}>
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${on ? 'bg-emerald-600 text-white' : 'bg-muted text-muted-foreground'}`}>
            <Power className="size-5" />
          </span>
          <div>
            <p className="text-base font-semibold">Master switch · {on ? 'On' : 'Off'}</p>
            <p className="text-sm text-muted-foreground">
              {on
                ? `Live in ${storeOn} store${storeOn === 1 ? '' : 's'}. A store also needs its own switch on and a form link.`
                : 'Off for every store — all stores show the usual Voice of Lucira prompt, whatever their own switch says.'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {withLink.length} of {settings.stores.length} stores have a form link
              {settings.master.updatedAt && ` · changed ${dateTime(settings.master.updatedAt)} by ${settings.master.updatedBy}`}
            </p>
            {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
          </div>
        </div>
        <label className="flex items-center gap-3 self-end sm:self-center">
          <span className="text-sm font-medium">{on ? 'On' : 'Off'}</span>
          <Switch size="lg" checked={on} disabled={busy} onCheckedChange={toggle} aria-label="Loss of sale master switch" />
        </label>
      </CardContent>
    </Card>
  );
}

function StoreRow({ store, masterOn, onChanged, onConnect }) {
  const [url, setUrl] = useState(store.formUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const status = STATUS[statusOf(store, masterOn)];
  const StatusIcon = status.icon;
  const dirty = url.trim() !== (store.formUrl ?? '');

  const save = async (body) => {
    setBusy(true);
    setError(null);
    try {
      await callApi(`/api/loss-of-sale/settings/${store.companyId}`, { method: 'PATCH', body });
      await onChanged();
      if (body.formUrl !== undefined) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-4 lg:grid lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] lg:items-center lg:gap-4">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Store className="size-4" /></span>
        <div className="min-w-0">
          <p className="truncate font-medium">{store.name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {store.code && <Badge variant="outline">{store.code}</Badge>}
            <Badge className={status.className} title={status.help}><StatusIcon /> {status.label}</Badge>
          </div>
        </div>
      </div>

      <form
        className="flex min-w-0 flex-col gap-1"
        onSubmit={(e) => { e.preventDefault(); save({ formUrl: url }); }}
      >
        <div className="flex gap-2">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://forms.gle/… or https://docs.google.com/forms/…"
            aria-label={`Google Form link for ${store.name}`}
            className="h-9 min-w-0 flex-1 font-mono text-xs"
            disabled={busy}
          />
          <Button type="submit" size="sm" className="h-9" disabled={busy || !dirty}>
            <Save /> {saved ? 'Saved' : 'Save'}
          </Button>
          {store.formUrl && (
            <Button asChild type="button" size="icon-sm" variant="ghost" className="h-9 w-9" title="Open the form">
              <a href={store.formUrl} target="_blank" rel="noopener noreferrer"><ExternalLink /></a>
            </Button>
          )}
        </div>
        {error ? (
          <p className="text-xs text-destructive">{error}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {store.responses
              ? `${store.responses} response${store.responses === 1 ? '' : 's'} received · last ${dateTime(store.lastResponseAt)}`
              : 'No form responses received yet'}
            {store.updatedAt && ` · changed ${dateTime(store.updatedAt)} by ${store.updatedBy}`}
          </p>
        )}
      </form>

      <div className="flex items-center justify-between gap-3 lg:justify-end">
        <Button type="button" variant="outline" size="sm" onClick={() => onConnect(store)}>
          <Plug /> {store.keyHint ? 'Form script' : 'Connect form'}
        </Button>
        <label className="flex items-center gap-2">
          <span className="w-7 text-sm text-muted-foreground">{store.enabled ? 'On' : 'Off'}</span>
          <Switch
            checked={store.enabled}
            disabled={busy || (!store.formUrl && !store.enabled)}
            onCheckedChange={(enabled) => save({ enabled })}
            aria-label={`Loss of sale for ${store.name}`}
            title={!store.formUrl ? 'Save a form link first' : undefined}
          />
        </label>
      </div>
    </div>
  );
}

export default function StoreSettings({ settings, onChanged }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [connecting, setConnecting] = useState(null);
  const masterOn = settings.master.enabled;

  const counts = useMemo(() => {
    const c = { all: settings.stores.length, live: 0, off: 0, nolink: 0 };
    for (const s of settings.stores) {
      const st = statusOf(s, masterOn);
      if (st === 'live' || st === 'waiting') c.live += 1;
      else c[st] += 1;
    }
    return c;
  }, [settings.stores, masterOn]);

  const shown = settings.stores.filter((s) => {
    const st = statusOf(s, masterOn);
    if (filter === 'live' && st !== 'live' && st !== 'waiting') return false;
    if (filter === 'off' && st !== 'off') return false;
    if (filter === 'nolink' && st !== 'nolink') return false;
    const q = query.trim().toLowerCase();
    return !q || s.name.toLowerCase().includes(q) || String(s.code ?? '').toLowerCase().includes(q);
  });

  return (
    <div className="flex flex-col gap-3">
      {!masterOn && counts.live > 0 && (
        <p className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <TriangleAlert className="size-4 shrink-0" />
          {counts.live} store{counts.live === 1 ? ' is' : 's are'} switched on but nothing shows on the POS until the master switch is on.
        </p>
      )}
      <Card className="gap-0 py-0">
        <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a store or code…" aria-label="Find a store" className="h-9 pl-8" />
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show stores">
            {FILTERS.map((f) => (
              <Button key={f.key} type="button" size="sm" variant={filter === f.key ? 'default' : 'outline'} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
                {f.label} <span className="tabular-nums opacity-70">{counts[f.key]}</span>
              </Button>
            ))}
          </div>
        </div>
        <div className="divide-y">
          {shown.map((s) => (
            <StoreRow key={s.companyId} store={s} masterOn={masterOn} onChanged={onChanged} onConnect={setConnecting} />
          ))}
          {!shown.length && <p className="p-6 text-center text-sm text-muted-foreground">No store matches.</p>}
        </div>
      </Card>
      <ScriptDialog
        store={connecting}
        open={!!connecting}
        onOpenChange={(o) => { if (!o) { setConnecting(null); onChanged(); } }}
        onKeyChanged={onChanged}
      />
    </div>
  );
}
