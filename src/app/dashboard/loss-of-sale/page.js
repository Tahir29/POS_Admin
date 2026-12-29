'use client';

// Loss of Sale — the on/off switches only (master + each store, head office included). What the POS does with
// them is described in lib/lossOfSale.js; the questions and the records live in the POS.

import { useCallback, useEffect, useState } from 'react';
import { HandCoins } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { callApi } from '@/components/lossOfSale/api';
import StoreSettings, { MasterCard } from '@/components/lossOfSale/StoreSettings';

export default function LossOfSalePage() {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => callApi('/api/loss-of-sale/settings')
    .then((d) => { setSettings(d); setError(null); })
    .catch((err) => setError(err.message)), []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <HandCoins className="size-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Loss of Sale</h1>
          <p className="text-sm text-muted-foreground">
            On: at every customer logout the POS asks &ldquo;Did the sale happen?&rdquo; — Yes takes the usual Voice of Lucira
            feedback, No opens the POS&rsquo;s loss of sale form. Off: the POS shows only the feedback, as before. A store
            needs both the master switch and its own switch on. The questions and records are on the POS&rsquo;s Loss of Sale page.
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error} <button type="button" className="underline" onClick={load}>Try again</button>
        </p>
      )}
      {settings ? (
        <>
          <MasterCard settings={settings} onChanged={load} />
          <StoreSettings settings={settings} onChanged={load} />
        </>
      ) : !error && <Skeleton className="h-96 rounded-xl" />}
    </div>
  );
}
