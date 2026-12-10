// src/lib/followUps/status.js
//
// Where a head-office follow-up stands, worked out from what already happened — nothing is stored per item:
//   calls      buyerCalls_POS rows logged AT THE ITEM'S STORE for the same mobile, after the list was sent
//              (from the POS's Head office follow-ups page or its Buyers page — same call log)
//   purchases  invoices / orders at ANY store for the same mobile, within CONVERT_DAYS of sending
//
// SAME RULES as lucira-pos's src/lib/hqFollowUps/status.js — keep the two files in step.

export const CONVERT_DAYS = 30;
export const MAX_UNREACHABLE = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export const STATUS_LABELS = {
  to_call: 'To call',
  retry: 'Try again',
  in_progress: 'In progress',
  converted: 'Converted',
  closed: 'Closed',
};

/**
 * @param {{ sentAt: Date }} item
 * @param {{ outcome: string, createdAt: Date, followUpAt?: Date|null, visitAt?: Date|null, jcName?: string }[]} calls  oldest first
 * @param {{ at: Date, amount: number }[]} purchases  at any store, oldest first
 */
export function followUpStatus(item, calls, purchases, now = Date.now()) {
  const sent = new Date(item.sentAt).getTime();
  const bills = purchases.filter((p) => {
    const t = new Date(p.at).getTime();
    return t >= sent && t < sent + CONVERT_DAYS * DAY_MS;
  });
  const last = calls.at(-1) ?? null;
  const base = {
    calls: calls.length,
    lastOutcome: last?.outcome ?? null,
    lastCallAt: last?.createdAt ?? null,
    lastJc: last?.jcName ?? null,
    reached: calls.some((c) => c.outcome !== 'not_reachable' && c.outcome !== 'wrong_number'),
    visitBooked: calls.some((c) => c.outcome === 'visit'),
  };

  if (bills.length) {
    return { ...base, status: 'converted', detail: 'Bought', convertedAmount: Math.round(bills.reduce((s, b) => s + (Number(b.amount) || 0), 0)), convertedAt: bills[0].at };
  }
  if (!last) return { ...base, status: 'to_call', detail: 'Not called yet' };

  switch (last.outcome) {
    case 'wrong_number':
      return { ...base, status: 'closed', detail: 'Wrong number' };
    case 'not_interested':
      return { ...base, status: 'closed', detail: 'Not interested' };
    case 'not_reachable': {
      const tries = calls.filter((c) => c.outcome === 'not_reachable').length;
      if (tries >= MAX_UNREACHABLE) return { ...base, status: 'closed', detail: `Not reachable after ${tries} tries` };
      const dueAt = new Date(new Date(last.createdAt).getTime() + DAY_MS);
      return { ...base, status: 'retry', detail: `Not reachable (${tries} of ${MAX_UNREACHABLE} tries)`, dueAt, due: dueAt.getTime() <= now };
    }
    case 'callback':
      return { ...base, status: 'in_progress', detail: 'Call back', dueAt: last.followUpAt ?? null, due: last.followUpAt ? new Date(last.followUpAt).getTime() <= now : false };
    case 'visit':
      return { ...base, status: 'in_progress', detail: 'Store visit booked', dueAt: last.visitAt ?? null, due: false };
    default: // interested
      return { ...base, status: 'in_progress', detail: 'Interested', dueAt: last.followUpAt ?? null, due: last.followUpAt ? new Date(last.followUpAt).getTime() <= now : false };
  }
}
