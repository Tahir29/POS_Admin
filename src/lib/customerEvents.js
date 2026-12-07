// src/lib/customerEvents.js
//
// Event counts per customer for a date range — the "Customer Events" page.
// Built from exactly the same events as the Activity Log (lib/activity.js
// loadEvents), so the two pages always agree; this only groups them by
// customer and counts them by type.
//
// Customer = last 10 digits of the mobile. Some POS records carry no usable
// mobile (the POS saved a masked "******5445"), only the OrnaVerse party_id;
// those are matched to the customer through the LIVE customer list, so they
// land on the same row as the rest of that customer's events. Events that
// still can't be tied to anyone are counted separately (`unmatched`), never
// silently dropped. Store sessions (logins/logouts) have no customer and are
// left out.
//
// A customer is counted across every store unless the store filter is set,
// in which case only that store's events count (same rule as the Activity
// Log). Each row names the store(s) their events happened at, with counts.

import { loadEvents } from './activity';
import { getLiveCustomers } from './liveCustomers';
import { getStoreNames, storeName } from './stores';

const SESSION_KINDS = new Set(['login', 'logout', 'timeout', 'failed']);

// Event kind -> count column. Anything not listed counts as `other`.
const CATEGORY = {
  walk_in: 'walkIns',
  view: 'views',
  wishlist: 'wishlistAdds',
  wishlist_removed: 'wishlistRemoves',
  cart_started: 'cartAdds',
  cart_item_added: 'cartAdds',
  cart_item_removed: 'cartRemoves',
  cart_cleared: 'cartRemoves',
  invoice: 'purchases',
  order: 'purchases',
  return: 'returns',
  exchange: 'returns',
  buyback: 'returns',
  bill_cancelled: 'billChanges',
  bill_amount_changed: 'billChanges',
  bill_paid: 'billChanges',
  bill_removed: 'billChanges',
};

export const COUNT_KEYS = [
  'walkIns', 'views', 'wishlistAdds', 'wishlistRemoves', 'cartAdds', 'cartRemoves',
  'purchases', 'returns', 'billChanges', 'other',
];

const UNKNOWN_STORE = 'Store unknown';

/**
 * @param {import('mongodb').Db} db
 * @param {{ from: Date, to: Date, store?: number|null }} params
 */
export async function loadCustomerEventCounts(db, { from, to, store = null }) {
  const [{ events, sources }, live, names] = await Promise.all([
    loadEvents(db, { from, to, store, limit: Infinity }),
    // Same cached list loadEvents uses; without it, id-only events stay unmatched.
    getLiveCustomers().catch(() => null),
    getStoreNames(db),
  ]);

  const customerKey = (e) => {
    if (e.mobile) return e.mobile;
    const liveMobile = e.partyId != null ? live?.get(e.partyId) : null;
    return liveMobile && liveMobile.length >= 10 ? liveMobile.slice(-10) : null;
  };

  const byCustomer = new Map();
  let unmatched = 0;
  for (const e of events) {
    if (e.type === 'session' || SESSION_KINDS.has(e.kind)) continue;
    const key = customerKey(e);
    if (!key) { unmatched += 1; continue; }

    let row = byCustomer.get(key);
    if (!row) {
      row = {
        mobile: key, customer: null, total: 0, purchaseValue: 0, lastAt: null,
        ...Object.fromEntries(COUNT_KEYS.map((k) => [k, 0])),
        storeCounts: new Map(), // name -> { direct, inferred }
      };
      byCustomer.set(key, row);
    }

    // Events arrive newest first: the first name seen is the latest one.
    row.customer ??= e.customer || null;
    row.lastAt ??= e.at;
    row.total += 1;
    const category = CATEGORY[e.kind] ?? 'other';
    row[category] += 1;
    if (category === 'purchases' && e.amount != null) row.purchaseValue += Number(e.amount) || 0;

    // An inferred event can point at more than one store (seen at both that
    // day) — it counts toward each, so store counts can add up past the total.
    const storeLabels = e.companyIds?.length ? e.companyIds.map((id) => storeName(names, id)) : [UNKNOWN_STORE];
    for (const label of storeLabels) {
      const c = row.storeCounts.get(label) ?? { direct: 0, inferred: 0 };
      c[e.storeInferred ? 'inferred' : 'direct'] += 1;
      row.storeCounts.set(label, c);
    }
  }

  const rows = [...byCustomer.values()]
    .map(({ storeCounts, ...row }) => ({
      ...row,
      purchaseValue: row.purchases ? Math.round(row.purchaseValue * 100) / 100 : null,
      stores: [...storeCounts]
        .sort((a, b) => (b[1].direct + b[1].inferred) - (a[1].direct + a[1].inferred) || a[0].localeCompare(b[0]))
        .map(([name, c]) => {
          if (!c.inferred) return `${name} (${c.direct})`;
          if (!c.direct) return `${name} (${c.inferred} inferred)`;
          return `${name} (${c.direct} + ${c.inferred} inferred)`;
        })
        .join(', '),
    }))
    .sort((a, b) => b.total - a.total || new Date(b.lastAt) - new Date(a.lastAt));

  const totals = Object.fromEntries(COUNT_KEYS.map((k) => [k, rows.reduce((sum, r) => sum + r[k], 0)]));
  totals.events = rows.reduce((sum, r) => sum + r.total, 0);
  totals.customers = rows.length;
  totals.unmatched = unmatched;

  return { rows, totals, sources };
}
