'use client';

// Every "Did the sale happen?" answered on the POS, with what OrnaVerse showed for that customer at that moment
// (a posted bill or order at this store today) — so a JC's answer can be checked against the real sale.

import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import DataTable from '@/components/DataTable';
import { Button } from '@/components/ui/button';
import { dateTime } from '@/lib/format';
import { storeLabel } from './api';

const POS_CHECK = { yes: 'Bill / order found', no: 'No bill or order' };
const VIEWS = [
  { key: 'all', label: 'All' },
  { key: 'no', label: 'No sale' },
  { key: 'yes', label: 'Sale' },
  { key: 'mismatch', label: 'Answer ≠ OrnaVerse' },
];

const COLUMNS = [
  { title: 'When', data: 'at', render: dateTime, responsivePriority: 2 },
  { title: 'Customer', data: 'customerName', responsivePriority: 1 },
  { title: 'Mobile', data: 'customerMobile' },
  { title: 'Store', data: 'store' },
  { title: 'JC', data: 'jcName', responsivePriority: 3 },
  { title: 'Sale happened?', data: 'answer', responsivePriority: 4 },
  { title: 'OrnaVerse today', data: 'posCheckText' },
  { title: 'Check', data: 'checkText' },
  { title: 'Loss of sale form', data: 'formText' },
  { title: 'Login', data: 'user' },
];

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export default function PosAnswers({ events }) {
  const [view, setView] = useState('all');
  const rows = useMemo(() => events.map((e) => ({
    ...e,
    store: storeLabel(e.storeName, e.storeCode),
    answer: e.saleHappened ? 'Yes' : 'No',
    posCheckText: POS_CHECK[e.posCheck] ?? 'Could not check',
    checkText: e.mismatch ? `Differs${e.warned ? ' (warned, kept answer)' : ''}` : 'Matches',
    formText: e.saleHappened ? '—' : e.formFilled ? 'Filled' : e.googleForm ? 'Google Form (old)' : 'Not filled yet',
  })), [events]);
  const shown = rows.filter((r) => view === 'all'
    || (view === 'no' && !r.saleHappened)
    || (view === 'yes' && r.saleHappened)
    || (view === 'mismatch' && r.mismatch));

  const exportCsv = () => {
    const lines = [COLUMNS.map((c) => csvCell(c.title)).join(','),
      ...shown.map((r) => COLUMNS.map((c) => csvCell(c.render ? c.render(r[c.data]) : r[c.data])).join(','))];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `loss-of-sale-pos-answers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show answers">
          {VIEWS.map((v) => {
            const n = rows.filter((r) => v.key === 'all' || (v.key === 'no' && !r.saleHappened) || (v.key === 'yes' && r.saleHappened) || (v.key === 'mismatch' && r.mismatch)).length;
            return (
              <Button key={v.key} type="button" size="sm" variant={view === v.key ? 'default' : 'outline'} aria-pressed={view === v.key} onClick={() => setView(v.key)}>
                {v.label} <span className="tabular-nums opacity-70">{n}</span>
              </Button>
            );
          })}
        </div>
        <Button type="button" variant="outline" size="sm" onClick={exportCsv} disabled={!shown.length}>
          <Download /> Export CSV
        </Button>
      </div>
      <DataTable data={shown} columns={COLUMNS} />
    </div>
  );
}
