'use client';

// One store's Google Form setup: the Apps Script (with the store's own key) to paste into the form, and a way to
// replace the key if it ever leaks. See lib/lossOfSale.js → scriptFor.

import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { dateTime } from '@/lib/format';
import { callApi } from './api';

const STEPS = [
  'Open the store\'s Google Form in edit mode → ⋮ (More) → Apps Script.',
  'Delete what is in the editor, paste the script below and press Save.',
  'Pick "install" in the function list at the top and press Run. Allow access when Google asks — this only has to be done once per form.',
  'Optional: pick "sendAllExisting" and press Run to bring in responses the form already has. Running it again never makes duplicates.',
];

export default function ScriptDialog({ store, open, onOpenChange, onKeyChanged }) {
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [reload, setReload] = useState(0);
  // The loaded script remembers which store/reload it is for; anything else counts as still loading.
  const key = open && store ? `${store.companyId}|${reload}` : null;
  const [loaded, setLoaded] = useState({ key: null, data: null, error: null });
  const data = loaded.key === key ? loaded.data : null;
  const error = actionError ?? (loaded.key === key ? loaded.error : null);

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    callApi(`/api/loss-of-sale/settings/${store.companyId}`)
      .then((d) => { if (!cancelled) setLoaded({ key, data: d, error: null }); })
      .catch((err) => { if (!cancelled) setLoaded({ key, data: null, error: err.message }); });
    return () => { cancelled = true; };
  }, [key, store]);

  const copy = async () => {
    await navigator.clipboard.writeText(data.script);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const regenerate = async () => {
    setBusy(true);
    try {
      await callApi(`/api/loss-of-sale/settings/${store.companyId}`, { method: 'POST', body: { action: 'regenerate-key' } });
      setConfirming(false);
      setReload((n) => n + 1);
      onKeyChanged?.();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setConfirming(false); setActionError(null); onOpenChange(o); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Connect {store?.name}&rsquo;s Google Form</DialogTitle>
          <DialogDescription>
            Every response to this store&rsquo;s loss of sale form will be saved here, with the store and the time it was submitted.
          </DialogDescription>
        </DialogHeader>

        <ol className="flex flex-col gap-2">
          {STEPS.map((s, i) => (
            <li key={s} className="flex gap-3 text-sm">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{i + 1}</span>
              <span className="pt-0.5 text-muted-foreground">{s}</span>
            </li>
          ))}
        </ol>

        {error && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}

        {!data && !error && <Skeleton className="h-64 w-full rounded-lg" />}
        {data && (
          <div className="relative">
            <pre className="max-h-80 overflow-auto rounded-lg border bg-muted/50 p-4 font-mono text-xs leading-relaxed">{data.script}</pre>
            <Button type="button" size="sm" className="absolute top-2 right-2" onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy script'}
            </Button>
          </div>
        )}

        {data && (
          <div className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2 text-sm">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div>
                <p className="font-medium">Store key</p>
                <p className="text-xs text-muted-foreground">
                  Built into the script; it only lets this form add responses for this store. Created {dateTime(data.keyCreatedAt)}.
                </p>
              </div>
            </div>
            {!confirming ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
                <RefreshCw /> New key
              </Button>
            ) : (
              <div className="flex flex-col gap-2 rounded-md bg-amber-50 p-2 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="flex items-center gap-1.5 text-xs font-medium">
                  <TriangleAlert className="size-3.5" /> The form stops sending until its script is replaced with the new one.
                </p>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="destructive" onClick={regenerate} disabled={busy}>
                    {busy ? 'Replacing…' : 'Replace key'}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>Cancel</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
