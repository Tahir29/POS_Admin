'use client';

// The period at a glance: how visits ended, forms filled in vs "No sale" answers, and where staff answered
// differently from what OrnaVerse shows (a bill found / not found for that customer today) — per store and per JC.

import { useMemo } from 'react';
import { ClipboardList, ClipboardX, HandCoins, LogOut, ShieldAlert, ShoppingBag } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { storeLabel } from './api';

const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '—');

function Stat({ icon: Icon, label, value, hint, tone = 'default' }) {
  const tones = {
    default: 'bg-primary/10 text-primary',
    good: 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-400',
    bad: 'bg-red-600/10 text-red-700 dark:text-red-400',
    warn: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  };
  return (
    <Card size="sm">
      <CardContent className="flex items-start gap-3">
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${tones[tone]}`}><Icon className="size-5" /></span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold tabular-nums">{value}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function summarise(events, records) {
  const stores = new Map();
  const jcs = new Map();
  const storeRow = (id, name, code) => {
    if (!stores.has(id)) stores.set(id, { id, name, code, ended: 0, yes: 0, no: 0, forms: 0, missing: 0, mismatch: 0 });
    return stores.get(id);
  };
  for (const e of events) {
    const s = storeRow(e.storeId, e.storeName, e.storeCode);
    s.ended += 1;
    if (e.saleHappened) s.yes += 1; else s.no += 1;
    if (e.mismatch) s.mismatch += 1;
    if (!e.saleHappened && !e.googleForm && !e.formFilled) s.missing += 1;
    const key = `${e.storeId}|${e.jcId ?? e.jcName ?? 'none'}`;
    if (!jcs.has(key)) jcs.set(key, { key, name: e.jcName ?? 'Not picked', store: storeLabel(e.storeName, e.storeCode), yes: 0, no: 0, yesNoBill: 0, noWithBill: 0 });
    const j = jcs.get(key);
    if (e.saleHappened) j.yes += 1; else j.no += 1;
    if (e.mismatch && e.saleHappened) j.yesNoBill += 1;
    if (e.mismatch && !e.saleHappened) j.noWithBill += 1;
  }
  for (const r of records) storeRow(r.storeId, r.storeName, r.storeCode).forms += 1;
  return {
    stores: [...stores.values()].sort((a, b) => b.no - a.no || b.ended - a.ended),
    jcs: [...jcs.values()].sort((a, b) => (b.yesNoBill + b.noWithBill) - (a.yesNoBill + a.noWithBill) || b.no - a.no),
  };
}

export default function Overview({ events, records }) {
  const { stores, jcs } = useMemo(() => summarise(events, records), [events, records]);
  const yes = events.filter((e) => e.saleHappened).length;
  const no = events.length - yes;
  const mismatch = events.filter((e) => e.mismatch).length;
  // A "No" answered on the POS since the form moved in, with no form saved for it. (Older "No"s opened a Google
  // Form, whose answers never reached the admin, so they are not counted as missing.)
  const missing = events.filter((e) => !e.saleHappened && !e.googleForm && !e.formFilled).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <Stat icon={LogOut} label="Visits ended" value={events.length} hint="Asked “Did the sale happen?”" />
        <Stat icon={ShoppingBag} label="Sale happened" value={yes} hint={pct(yes, events.length)} tone="good" />
        <Stat icon={HandCoins} label="No sale" value={no} hint={pct(no, events.length)} tone="bad" />
        <Stat icon={ClipboardList} label="Forms filled" value={records.length} hint="Loss of sale forms on the POS" />
        <Stat icon={ClipboardX} label="Forms not filled" value={missing} hint="“No sale” with no form saved" tone={missing ? 'warn' : 'default'} />
        <Stat icon={ShieldAlert} label="Answer ≠ OrnaVerse" value={mismatch} hint="Staff answer vs bills today" tone={mismatch ? 'warn' : 'default'} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>By store</CardTitle>
          <CardDescription>Stores with the most lost sales first.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">Visits ended</TableHead>
                <TableHead className="text-right">Sale</TableHead>
                <TableHead className="text-right">No sale</TableHead>
                <TableHead className="text-right">Forms filled</TableHead>
                <TableHead className="text-right">Answer ≠ OrnaVerse</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stores.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{storeLabel(s.name, s.code)}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.ended}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.yes}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.no}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {s.forms}
                    {s.missing > 0 && <Badge variant="outline" className="ml-2 border-amber-500 text-amber-700">{s.missing} missing</Badge>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {s.mismatch ? <Badge className="bg-amber-500 text-white">{s.mismatch}</Badge> : 0}
                  </TableCell>
                </TableRow>
              ))}
              {!stores.length && (
                <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Nothing recorded for this period.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>By jewellery consultant</CardTitle>
          <CardDescription>
            Where the JC&rsquo;s answer disagreed with OrnaVerse: “Yes” with no bill or order for the customer today, or “No” when one exists.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>JC</TableHead>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">Sale</TableHead>
                <TableHead className="text-right">No sale</TableHead>
                <TableHead className="text-right">“Yes”, no bill</TableHead>
                <TableHead className="text-right">“No”, bill found</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jcs.map((j) => (
                <TableRow key={j.key}>
                  <TableCell className="font-medium">{j.name}</TableCell>
                  <TableCell className="text-muted-foreground">{j.store}</TableCell>
                  <TableCell className="text-right tabular-nums">{j.yes}</TableCell>
                  <TableCell className="text-right tabular-nums">{j.no}</TableCell>
                  <TableCell className="text-right tabular-nums">{j.yesNoBill ? <Badge className="bg-amber-500 text-white">{j.yesNoBill}</Badge> : 0}</TableCell>
                  <TableCell className="text-right tabular-nums">{j.noWithBill ? <Badge className="bg-amber-500 text-white">{j.noWithBill}</Badge> : 0}</TableCell>
                </TableRow>
              ))}
              {!jcs.length && (
                <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Nothing recorded for this period.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
