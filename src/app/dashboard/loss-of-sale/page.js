'use client';

// Loss of Sale — see lib/lossOfSale.js for what the POS does with these settings.
//   Stores       master switch and each store's switch
//   Questions    the loss of sale form's questions (one set for every store)
//   Overview     the period at a glance, by store and by JC
//   Records      every loss of sale form filled in on the POS
//   POS answers  every "Did the sale happen?" answer, checked against OrnaVerse
// The three data tabs follow the admin-wide date/store filter.

import { Suspense, useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ClipboardList, FileQuestion, HandCoins, LayoutGrid, ListChecks, RefreshCw, Settings2 } from 'lucide-react';
import FilterBar from '@/components/FilterBar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useFilters } from '@/hooks/use-filters';
import { callApi } from '@/components/lossOfSale/api';
import StoreSettings, { MasterCard } from '@/components/lossOfSale/StoreSettings';
import Overview from '@/components/lossOfSale/Overview';
import Records from '@/components/lossOfSale/Records';
import QuestionEditor from '@/components/lossOfSale/QuestionEditor';
import PosAnswers from '@/components/lossOfSale/PosAnswers';
import { useLossData } from '@/components/lossOfSale/useLossData';

const TABS = [
  { key: 'stores', label: 'Stores', icon: Settings2 },
  { key: 'questions', label: 'Questions', icon: FileQuestion },
  { key: 'overview', label: 'Overview', icon: LayoutGrid },
  { key: 'records', label: 'Records', icon: ClipboardList },
  { key: 'answers', label: 'POS answers', icon: ListChecks },
];

function DataTabs({ tab }) {
  const { query } = useFilters();
  const { events, records, loading, error, reload } = useLossData(query);
  const [questions, setQuestions] = useState(null);
  useEffect(() => {
    if (tab !== 'records') return;
    callApi('/api/loss-of-sale/questions').then((d) => setQuestions(d.questions)).catch(() => setQuestions([]));
  }, [tab]);
  return (
    <>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><FilterBar /></div>
        <Button type="button" variant="outline" size="icon" onClick={reload} title="Reload" aria-label="Reload"><RefreshCw /></Button>
      </div>
      {error && <p className="mb-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {loading ? (
        <div className="grid gap-3"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>
      ) : (
        <>
          {tab === 'overview' && <Overview events={events} records={records} />}
          {tab === 'records' && <Records records={records} questions={questions} />}
          {tab === 'answers' && <PosAnswers events={events} />}
        </>
      )}
    </>
  );
}

function LossOfSale() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'stores';
  const setTab = (next) => {
    const q = new URLSearchParams(params.toString());
    if (next === 'stores') q.delete('tab'); else q.set('tab', next);
    router.replace(q.toString() ? `${pathname}?${q}` : pathname, { scroll: false });
  };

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
            When a store has it on, the POS asks &ldquo;Did the sale happen?&rdquo; at every customer logout — Yes takes the usual
            Voice of Lucira feedback, No opens the POS&rsquo;s loss of sale form, which staff must fill in before moving on.
            Stores see their own records on the POS&rsquo;s Loss of Sale page. Off, it works exactly as before.
          </p>
        </div>
      </div>

      {error && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {settings ? <MasterCard settings={settings} onChanged={load} /> : !error && <Skeleton className="h-24 rounded-xl" />}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Loss of sale sections">
          {TABS.map(({ key, label, icon: Icon }) => (
            <TabsTrigger key={key} value={key}><Icon /> {label}</TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="stores">
          {settings ? <StoreSettings settings={settings} onChanged={load} /> : <Skeleton className="h-96 rounded-xl" />}
        </TabsContent>
        <TabsContent value="questions">
          {tab === 'questions' && <QuestionEditor />}
        </TabsContent>
        {tab !== 'stores' && tab !== 'questions' && (
          <TabsContent value={tab} forceMount>
            <DataTabs tab={tab} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

export default function LossOfSalePage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <LossOfSale />
    </Suspense>
  );
}
