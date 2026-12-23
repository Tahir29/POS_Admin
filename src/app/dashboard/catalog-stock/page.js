'use client';

// Catalogue Stock — which OrnaVerse stock locations the POS catalogue counts as "in stock". See lib/catalogStock.js.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, MapPin, Plus, Power, RotateCcw, Save, Search, Store, Undo2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { dateTime } from '@/lib/format';
import { callApi, storeLabel } from '@/components/lossOfSale/api';

const API_URL = '/api/catalog-stock/settings';
const lower = (s) => String(s).toLowerCase();
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

function MasterCard({ settings, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const on = settings.enabled;

  const toggle = async (next) => {
    setBusy(true);
    setError(null);
    try {
      await callApi(API_URL, { method: 'PATCH', body: { enabled: next } });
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
            <p className="text-base font-semibold">Show only the ticked locations · {on ? 'On' : 'Off'}</p>
            <p className="text-sm text-muted-foreground">
              {on
                ? `The POS catalogue counts only stock in: ${settings.locations.join(', ') || '—'}.`
                : 'Off — the POS catalogue counts stock in every OrnaVerse location, exactly as before.'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Takes effect on the POS within about a minute
              {settings.updatedAt && ` · changed ${dateTime(settings.updatedAt)} by ${settings.updatedBy}`}
            </p>
            {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
          </div>
        </div>
        <label className="flex items-center gap-3 self-end sm:self-center">
          <span className="text-sm font-medium">{on ? 'On' : 'Off'}</span>
          <Switch size="lg" checked={on} disabled={busy} onCheckedChange={toggle} aria-label="Catalogue stock filter" />
        </label>
      </CardContent>
    </Card>
  );
}

function CheckRow({ checked, onChange, children, hint, onRemove, removeLabel, removeIcon: RemoveIcon = X }) {
  const row = (
    <label className={`flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 transition-colors ${checked ? 'border-primary/50 bg-primary/5' : 'hover:bg-muted/50'}`}>
      <input type="checkbox" className="size-4 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0 flex-1 text-sm">{children}</span>
      {hint && <span className="shrink-0 text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
  if (!onRemove) return row;
  return (
    <div className="flex items-center gap-2">
      {row}
      <Button type="button" variant="outline" size="icon" className="size-11 shrink-0" onClick={onRemove} title={removeLabel} aria-label={removeLabel}>
        <RemoveIcon />
      </Button>
    </div>
  );
}

function SettingsForm({ settings, onSaved }) {
  const [locations, setLocations] = useState(settings.locations);
  const [exempt, setExempt] = useState(settings.exemptCompanyIds);
  const [custom, setCustom] = useState(settings.customLocations ?? []);
  const [hidden, setHidden] = useState(settings.hiddenLocations ?? []);
  const [showHidden, setShowHidden] = useState(false);
  const [newName, setNewName] = useState('');
  const [storeSearch, setStoreSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const choices = useMemo(() => {
    const all = settings.knownLocations.filter((l) => !l.custom);
    for (const name of custom) if (!all.some((l) => lower(l.name) === lower(name))) all.push({ name, lastSeenAt: null, custom: true });
    return all.sort((a, b) => a.name.localeCompare(b.name));
  }, [settings.knownLocations, custom]);
  const isHidden = (name) => hidden.some((h) => lower(h) === lower(name));
  const hiddenCount = choices.filter((l) => !l.custom && isHidden(l.name)).length;
  const shown = choices.filter((l) => l.custom || showHidden || !isHidden(l.name));
  const stores = useMemo(() => {
    const q = lower(storeSearch.trim());
    return settings.stores.filter((s) => !q || lower(storeLabel(s.name, s.code)).includes(q));
  }, [settings.stores, storeSearch]);

  const appliedCount = settings.stores.filter((st) => !exempt.includes(st.companyId)).length;
  const allApplied = appliedCount === settings.stores.length;
  const isTicked = (name) => locations.some((l) => lower(l) === lower(name));
  const tick = (name, on) => setLocations((cur) => (on ? [...cur, name] : cur.filter((l) => lower(l) !== lower(name))));
  const dirty = !sameSet(locations.map(lower), settings.locations.map(lower))
    || !sameSet(exempt, settings.exemptCompanyIds)
    || !sameSet(custom.map(lower), (settings.customLocations ?? []).map(lower))
    || !sameSet(hidden.map(lower), (settings.hiddenLocations ?? []).map(lower));

  const addLocation = () => {
    const name = newName.trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (!choices.some((l) => lower(l.name) === lower(name))) setCustom((cur) => [...cur, name]);
    setHidden((cur) => cur.filter((h) => lower(h) !== lower(name))); // typing a hidden name brings it back
    if (!isTicked(name)) tick(name, true);
    setNewName('');
  };
  // A typed-in name is deleted; an OrnaVerse name is hidden from the list. Either way it is unticked.
  const removeLocation = (l) => {
    if (l.custom) setCustom((cur) => cur.filter((c) => lower(c) !== lower(l.name)));
    else setHidden((cur) => [...cur, l.name]);
    tick(l.name, false);
  };
  const unhide = (name) => setHidden((cur) => cur.filter((h) => lower(h) !== lower(name)));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await callApi(API_URL, { method: 'PATCH', body: { locations, exemptCompanyIds: exempt, customLocations: custom, hiddenLocations: hidden } });
    } catch (err) {
      setError(err.message);
      setBusy(false);
      return;
    }
    await onSaved(); // reloads the settings, which resets this form
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="size-4 text-primary" />
            <p className="font-semibold">Locations that count as in stock</p>
            <Badge variant="secondary" className="ml-auto">{locations.length} ticked</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Names come from OrnaVerse. Add any other by its exact name. × removes a name from the list (OrnaVerse names can be shown again). Usually only <strong>Finish Goods</strong> is ticked.
          </p>
          <div className="grid gap-2">
            {shown.map((l) => (
              <CheckRow
                key={l.name}
                checked={isTicked(l.name)}
                onChange={(on) => tick(l.name, on)}
                hint={l.custom ? 'added by hand' : l.lastSeenAt ? `seen ${dateTime(l.lastSeenAt)}` : 'from OrnaVerse'}
                onRemove={!l.custom && isHidden(l.name) ? () => unhide(l.name) : () => removeLocation(l)}
                removeLabel={!l.custom && isHidden(l.name) ? `Show ${l.name} again` : `Remove ${l.name}`}
                removeIcon={!l.custom && isHidden(l.name) ? Undo2 : X}
              >
                <span className={!l.custom && isHidden(l.name) ? 'text-muted-foreground line-through' : undefined}>{l.name}</span>
              </CheckRow>
            ))}
          </div>
          {hiddenCount > 0 && (
            <button type="button" className="self-start text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => setShowHidden((v) => !v)}>
              {showHidden ? 'Hide removed names' : `Show hidden names (${hiddenCount})`}
            </button>
          )}
          <div className="flex gap-2">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLocation(); } }}
              placeholder="Add a location by its exact OrnaVerse name"
              className="h-11"
              maxLength={80}
            />
            <Button type="button" variant="outline" className="h-11" onClick={addLocation} disabled={!newName.trim()}>
              <Plus /> Add
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Store className="size-4 text-primary" />
            <p className="font-semibold">Stores the filter applies to</p>
            <Badge variant="secondary" className="ml-auto">{appliedCount} of {settings.stores.length}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Ticked stores show only the ticked locations. An unticked store&rsquo;s stock is shown from every location,
            as before. New stores are ticked automatically.
          </p>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={storeSearch} onChange={(e) => setStoreSearch(e.target.value)} placeholder="Search stores" className="h-11 pl-9" />
          </div>
          <CheckRow checked={allApplied} onChange={(on) => setExempt(on ? [] : settings.stores.map((s) => s.companyId))} hint={allApplied ? 'all ticked' : null}>
            <span className="font-medium">Select all stores</span>
          </CheckRow>
          <div className="grid max-h-[420px] gap-2 overflow-y-auto pr-1">
            {stores.map((s) => (
              <CheckRow
                key={s.companyId}
                checked={!exempt.includes(s.companyId)}
                onChange={(on) => setExempt((cur) => (on ? cur.filter((id) => id !== s.companyId) : [...cur, s.companyId]))}
              >
                {storeLabel(s.name, s.code)}
              </CheckRow>
            ))}
            {!stores.length && <p className="py-6 text-center text-sm text-muted-foreground">No store matches.</p>}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
        <Button type="button" className="h-11" onClick={save} disabled={busy || !dirty}>
          <Save /> {busy ? 'Saving…' : 'Save changes'}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={busy || !dirty}
          onClick={() => { setLocations(settings.locations); setExempt(settings.exemptCompanyIds); setCustom(settings.customLocations ?? []); setHidden(settings.hiddenLocations ?? []); }}
        >
          <RotateCcw /> Undo changes
        </Button>
        {settings.enabled && !locations.length && (
          <span className="text-sm text-destructive">Tick at least one location while the switch is on.</span>
        )}
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>
    </div>
  );
}

export default function CatalogStockPage() {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const [savedAt, setSavedAt] = useState(null);
  const load = useCallback(() => callApi(API_URL)
    .then((d) => { setSettings(d); setError(null); setVersion((v) => v + 1); })
    .catch((err) => setError(err.message)), []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <Boxes className="size-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Catalogue Stock</h1>
          <p className="text-sm text-muted-foreground">
            OrnaVerse counts a piece as in stock wherever it sits — Finish Goods, but also Raw Material, Repair, QC and
            more. With this on, the POS catalogue (In Stock badge, store counts, search, product page) counts only the
            ticked locations. Billing, transfers and repairs are not affected.
          </p>
        </div>
      </div>

      {error && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {settings ? (
        <>
          <MasterCard settings={settings} onChanged={async () => { setSavedAt(null); await load(); }} />
          <SettingsForm key={version} settings={settings} onSaved={async () => { await load(); setSavedAt(Date.now()); }} />
          {savedAt && <p className="text-sm text-emerald-700">Saved. The POS picks it up within about a minute.</p>}
        </>
      ) : !error && (
        <div className="grid gap-3"><Skeleton className="h-24 rounded-xl" /><Skeleton className="h-96 rounded-xl" /></div>
      )}
    </div>
  );
}
