'use client';

// The loss of sale questions — one set for every store (lib/lossOfSaleQuestions.js). Staff see them on the POS's
// loss of sale form, in this order, under the details the POS fills in itself (store, date, customer, mobile, JC).

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, EyeOff, Info, ListPlus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { dateTime } from '@/lib/format';
import { CHOICE_TYPES, OTHER, TYPES, TYPE_LABELS } from '@/lib/lossOfSaleQuestions';
import { callApi } from './api';

let nextKey = 0;
const withKeys = (questions) => questions.map((q) => ({ ...q, optionsText: (q.options ?? []).join('\n'), _k: `k${nextKey++}` }));
const toPayload = (items) => items.map(({ _k, optionsText, ...q }) => ({
  ...q,
  options: CHOICE_TYPES.includes(q.type) ? optionsText.split('\n').map((o) => o.trim()).filter(Boolean) : [],
}));

function QuestionCard({ q, index, count, saved, onChange, onMove, onRemove }) {
  const choice = CHOICE_TYPES.includes(q.type);
  const optionCount = q.optionsText.split('\n').filter((o) => o.trim()).length;
  return (
    <Card size="sm" className={q.hidden ? 'opacity-60' : undefined}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-start gap-2">
          <span className="mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{index + 1}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`q-${q._k}`} className="sr-only">Question {index + 1}</Label>
            <Input
              id={`q-${q._k}`}
              value={q.text}
              onChange={(e) => onChange({ text: e.target.value })}
              placeholder="Question"
              maxLength={300}
              className="font-medium"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {q.hidden && <Badge variant="outline"><EyeOff /> Hidden</Badge>}
              {!saved && <Badge className="bg-sky-600 text-white">New</Badge>}
            </div>
          </div>
          <div className="flex shrink-0 gap-0.5">
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Move up"><ArrowUp /></Button>
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => onMove(1)} disabled={index === count - 1} aria-label="Move down"><ArrowDown /></Button>
            <Button type="button" size="icon-sm" variant="ghost" className="text-destructive" onClick={onRemove} aria-label="Delete question"><Trash2 /></Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_1fr]">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs text-muted-foreground">Answer type</Label>
              <Select value={q.type} onValueChange={(type) => onChange({ type })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TYPES.map((t) => <SelectItem key={t} value={t}>{TYPE_LABELS[t]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <label className="flex items-center justify-between gap-2 text-sm">
              Required
              <Switch checked={q.required} onCheckedChange={(required) => onChange({ required })} aria-label="Required" />
            </label>
            {choice && (
              <label className="flex items-center justify-between gap-2 text-sm">
                Allow &ldquo;{OTHER}&rdquo; with a text box
                <Switch checked={q.allowOther} onCheckedChange={(allowOther) => onChange({ allowOther })} aria-label="Allow Other" />
              </label>
            )}
            <label className="flex items-center justify-between gap-2 text-sm" title="Hidden questions are no longer asked; old answers stay on the records.">
              Hide from the form
              <Switch checked={q.hidden} onCheckedChange={(hidden) => onChange({ hidden })} aria-label="Hide from the form" />
            </label>
          </div>
          {choice ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`o-${q._k}`} className="text-xs text-muted-foreground">Choices — one per line ({optionCount})</Label>
              <Textarea
                id={`o-${q._k}`}
                value={q.optionsText}
                onChange={(e) => onChange({ optionsText: e.target.value })}
                rows={Math.min(12, Math.max(4, optionCount + 1))}
                className="font-mono text-xs"
                placeholder={'Ring\nEarring\nPendant'}
              />
            </div>
          ) : (
            <p className="self-center text-sm text-muted-foreground">
              {q.type === 'long' ? 'Staff type a paragraph.' : q.type === 'number' ? 'Staff type a number.' : 'Staff type one line.'}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function QuestionEditor() {
  const [loaded, setLoaded] = useState(null); // { questions, version, isDefault, updatedAt, updatedBy }
  const [items, setItems] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(null);

  const load = useCallback(() => callApi('/api/loss-of-sale/questions')
    .then((d) => { setLoaded(d); setItems(withKeys(d.questions)); setError(null); })
    .catch((err) => setError(err.message)), []);
  useEffect(() => { load(); }, [load]);

  const savedIds = useMemo(() => new Set(loaded?.isDefault ? [] : (loaded?.questions ?? []).map((q) => q.id)), [loaded]);
  const dirty = !!loaded && (loaded.isDefault || JSON.stringify(toPayload(items)) !== JSON.stringify(loaded.questions.map((q) => ({ ...q, options: q.options ?? [] }))));

  const change = (k, patch) => setItems((prev) => prev.map((q) => (q._k === k ? { ...q, ...patch } : q)));
  const move = (i, dir) => setItems((prev) => {
    const next = [...prev];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    return next;
  });
  const remove = (q) => {
    if (savedIds.has(q.id) && !window.confirm(`Delete "${q.text}"? Records already saved keep their answer. To stop asking it but keep it here, use "Hide from the form" instead.`)) return;
    setItems((prev) => prev.filter((x) => x._k !== q._k));
  };
  const add = () => setItems((prev) => [...prev, ...withKeys([{ text: '', type: 'single', required: true, allowOther: false, options: [], hidden: false }])]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await callApi('/api/loss-of-sale/questions', { method: 'PUT', body: { questions: toPayload(items), version: loaded.version } });
      await load();
      setSavedNote('Saved — the POS form uses these questions from now on.');
      setTimeout(() => setSavedNote(null), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) return error ? <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : <Skeleton className="h-96 rounded-xl" />;

  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" />
        <span>
          One set of questions for every store. The POS fills in the store, date, customer name and mobile, and asks for the
          Jewelry Consultant itself — they are not questions here. Every saved record keeps the question text it was asked, so
          changing or removing a question never changes old records.
        </span>
      </p>

      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background/95 p-3 backdrop-blur">
        <p className="text-sm text-muted-foreground">
          {loaded.isDefault
            ? 'Using the default questions (from the store form). Save to make them editable here.'
            : `Version ${loaded.version} · saved ${dateTime(loaded.updatedAt)} by ${loaded.updatedBy}`}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setItems(withKeys(loaded.questions))} disabled={!dirty || saving || loaded.isDefault}>
            <RotateCcw /> Discard changes
          </Button>
          <Button type="button" size="sm" onClick={save} disabled={!dirty || saving}>
            <Save /> {saving ? 'Saving…' : 'Save questions'}
          </Button>
        </div>
      </div>
      {error && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {savedNote && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{savedNote}</p>}

      {items.map((q, i) => (
        <QuestionCard
          key={q._k}
          q={q}
          index={i}
          count={items.length}
          saved={!!q.id && (savedIds.has(q.id) || loaded.isDefault)}
          onChange={(patch) => change(q._k, patch)}
          onMove={(dir) => move(i, dir)}
          onRemove={() => remove(q)}
        />
      ))}
      <Button type="button" variant="outline" className="self-start" onClick={add}><ListPlus /> Add question</Button>
    </div>
  );
}
