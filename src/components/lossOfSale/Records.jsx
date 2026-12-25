'use client';

// Every loss of sale form filled in on the POS: who, where, which JC, and each answer — one column per question
// (current questions first, then questions since removed, as old records still have them).

import { useMemo } from 'react';
import { Download } from 'lucide-react';
import DataTable from '@/components/DataTable';
import { Button } from '@/components/ui/button';
import { dateTime } from '@/lib/format';
import { OTHER } from '@/lib/lossOfSaleQuestions';
import { storeLabel } from './api';

const answerText = (a) => {
  if (!a || a.value == null || a.value === '') return '';
  const parts = Array.isArray(a.value) ? a.value : [a.value];
  return parts.map((v) => (v === OTHER && a.otherText ? `${OTHER}: ${a.otherText}` : String(v))).join(', ');
};

const csvCell = (v) => {
  const s = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export default function Records({ records, questions }) {
  const questionColumns = useMemo(() => {
    const cols = (questions ?? []).map((q) => ({ id: q.id, text: q.text }));
    for (const r of records) {
      for (const a of r.answers) if (!cols.some((c) => c.id === a.id)) cols.push({ id: a.id, text: a.question });
    }
    return cols;
  }, [records, questions]);

  const rows = useMemo(() => records.map((r) => {
    const byId = Object.fromEntries(r.answers.map((a) => [a.id, a]));
    return {
      ...r,
      store: storeLabel(r.storeName, r.storeCode),
      mobile: r.customerMobile ? `${r.customerMobile}${r.mobileMasked ? ' (masked)' : ''}` : '',
      sourceText: r.source === 'end_visit' ? 'End of visit' : 'New record',
      ...Object.fromEntries(questionColumns.map((c) => [`q_${c.id}`, answerText(byId[c.id])])),
    };
  }), [records, questionColumns]);

  const columns = [
    { title: 'When', data: 'submittedAt', render: dateTime, responsivePriority: 2 },
    { title: 'Customer', data: 'customerName', responsivePriority: 1 },
    { title: 'Mobile', data: 'mobile' },
    { title: 'Store', data: 'store' },
    { title: 'JC', data: 'jcName', responsivePriority: 3 },
    ...questionColumns.map((c) => ({ title: c.text, data: `q_${c.id}` })),
    { title: 'Recorded', data: 'sourceText' },
    { title: 'Login', data: 'user' },
  ];

  const exportCsv = () => {
    const lines = [columns.map((c) => csvCell(c.title)).join(','),
      ...rows.map((r) => columns.map((c) => csvCell(c.render ? c.render(r[c.data]) : r[c.data])).join(','))];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `loss-of-sale-records-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{rows.length} record{rows.length === 1 ? '' : 's'}</p>
        <Button type="button" variant="outline" size="sm" onClick={exportCsv} disabled={!rows.length}>
          <Download /> Export CSV
        </Button>
      </div>
      <DataTable data={rows} columns={columns} />
    </div>
  );
}
