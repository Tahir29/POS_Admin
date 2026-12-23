'use client';

// Every Google Form loss of sale response for the period: store code + name, submitted time, and each question
// with its answer. Exported as CSV with one column per question (questions differ between store forms).

import { useMemo, useState } from 'react';
import { ChevronDown, ClipboardList, Download, Mail, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { dateTime } from '@/lib/format';

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function exportCsv(rows) {
  const questions = [...new Set(rows.flatMap((r) => r.answers.map((a) => a.question)))];
  const header = ['Submitted (IST)', 'Store code', 'Store', 'Respondent email', ...questions];
  const lines = rows.map((r) => {
    const byQ = new Map(r.answers.map((a) => [a.question, a.answer]));
    return [dateTime(r.submittedAt), r.storeCode, r.storeName, r.respondentEmail, ...questions.map((q) => byQ.get(q))].map(csvCell).join(',');
  });
  const blob = new Blob([`\uFEFF${[header.map(csvCell).join(','), ...lines].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `loss-of-sale-responses-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function ResponseCard({ row }) {
  const [open, setOpen] = useState(false);
  const preview = row.answers.filter((a) => a.answer).slice(0, 2);
  return (
    <div className="p-4">
      <button type="button" className="flex w-full items-start gap-3 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><ClipboardList className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{row.storeName ?? 'Unknown store'}</span>
            {row.storeCode && <Badge variant="outline">{row.storeCode}</Badge>}
            <span className="text-xs text-muted-foreground">· {dateTime(row.submittedAt)}</span>
          </div>
          {!open && (
            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
              {preview.map((a) => `${a.question}: ${a.answer}`).join(' · ') || 'No answers'}
            </p>
          )}
        </div>
        <ChevronDown className={`mt-1 size-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <dl className="mt-3 grid gap-2 sm:ml-12">
          {row.answers.map((a, i) => (
            <div key={i} className="rounded-lg border bg-muted/30 p-3">
              <dt className="text-xs font-medium text-muted-foreground">{a.question || 'Untitled question'}</dt>
              <dd className="mt-0.5 text-sm whitespace-pre-wrap">{a.answer || '—'}</dd>
            </div>
          ))}
          {row.respondentEmail && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Mail className="size-3.5" /> {row.respondentEmail}</p>
          )}
        </dl>
      )}
    </div>
  );
}

export default function Responses({ responses }) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return responses;
    return responses.filter((r) => [r.storeName, r.storeCode, r.respondentEmail, ...r.answers.flatMap((a) => [a.question, a.answer])]
      .some((v) => String(v ?? '').toLowerCase().includes(q)));
  }, [responses, query]);

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search answers, store, email…" aria-label="Search responses" className="h-9 pl-8" />
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground tabular-nums">{shown.length} response{shown.length === 1 ? '' : 's'}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => exportCsv(shown)} disabled={!shown.length}>
            <Download /> Export CSV
          </Button>
        </div>
      </div>
      <div className="divide-y">
        {shown.map((r) => <ResponseCard key={r.id} row={r} />)}
        {!shown.length && (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {responses.length ? 'No response matches.' : 'No form responses for this period. A store\'s form sends its responses once its script is installed (Stores & forms → Form script).'}
          </p>
        )}
      </div>
    </Card>
  );
}
