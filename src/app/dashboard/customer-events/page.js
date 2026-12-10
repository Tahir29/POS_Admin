'use client';

// One row per customer: how many events they had in the picked date range,
// by type, and at which store(s). Same events as the Activity Log — see
// lib/customerEvents.js. Client Component for the same reason as
// activity/page.js (function-valued column renders).
import { Suspense, useMemo } from 'react';
import FilterBar from '@/components/FilterBar';
import RemoteDataTable from '@/components/RemoteDataTable';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useFilters } from '@/hooks/use-filters';
import { dash, dateTime, money } from '@/lib/format';

const count = (v) => (v ? v : '—');

const SUMMARY = [
  { key: 'customers', label: 'Customers' },
  { key: 'events', label: 'Total events' },
  { key: 'walkIns', label: 'Walk-ins' },
  { key: 'views', label: 'Product views' },
  { key: 'wishlistAdds', label: 'Wishlist adds' },
  { key: 'cartAdds', label: 'Cart adds' },
  { key: 'purchases', label: 'Purchases' },
];

function Summary({ data }) {
  if (!data?.totals) return null;
  const { totals, sources } = data;
  return (
    <div className="mb-4 flex flex-col gap-3">
      {sources && !sources.liveCheck && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          The LIVE customer check couldn&apos;t reach OrnaVerse, so product views, wishlists and carts are left out of these counts. Reload in a minute.
        </p>
      )}
      {sources && !sources.ornaverse && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          OrnaVerse walk-ins couldn&apos;t be loaded, so walk-ins are missing from these counts.
        </p>
      )}
      {totals.unmatched > 0 && (
        <p className="text-sm text-muted-foreground">
          {totals.unmatched.toLocaleString('en-IN')} more event{totals.unmatched === 1 ? '' : 's'} in this period couldn&apos;t be tied to a customer (no mobile or customer id on the record) and aren&apos;t counted below.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {SUMMARY.map(({ key, label }) => (
          <Card key={key} size="sm">
            <CardContent>
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="text-xl font-semibold tabular-nums">{(totals[key] ?? 0).toLocaleString('en-IN')}</div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// The same records as WebEngage events (lib/webengageExport.js). Plain
// links: the browser downloads the file with the session cookie attached.
function WebEngageDownload() {
  const { from, to } = useFilters();
  const range = `from=${from}&to=${to}`;
  const links = [
    { label: 'CSV — these dates', href: `/api/webengage-export?${range}&format=csv` },
    { label: 'JSON — these dates', href: `/api/webengage-export?${range}&format=json` },
    { label: 'CSV — all time', href: '/api/webengage-export?all=1&format=csv' },
    { label: 'JSON — all time', href: '/api/webengage-export?all=1&format=json' },
  ];
  return (
    <Card size="sm" className="mb-4">
      <CardContent className="flex flex-col gap-3">
        <div>
          <div className="text-sm font-medium">Download as WebEngage events</div>
          <p className="text-xs text-muted-foreground">
            Views, wishlist, cart adds/removals, purchases and walk-ins in WebEngage&apos;s own format (all stores).
            CSV opens in Excel; JSON is the exact WebEngage API body. Only a download — nothing is sent to WebEngage.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {links.map((l) => (
            <Button key={l.href} asChild size="sm" variant="outline">
              <a href={l.href} download>
                <Download />
                {l.label}
              </a>
            </Button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function CustomerEventsTable() {
  const { query, from, to } = useFilters();

  const columns = useMemo(() => {
    // One day picked -> open the customer's timeline on that day; a range -> their whole history.
    const day = from === to ? from : 'all';
    return [
      {
        title: 'Customer',
        data: 'customer',
        render: (v, type, row) => v || `Unnamed (${row.mobile.slice(-4)})`,
        href: (row) => `/dashboard/journey/${row.mobile}?day=${day}`,
        responsivePriority: 1,
      },
      { title: 'Mobile', data: 'mobile', render: dash, responsivePriority: 2 },
      { title: 'Total Events', data: 'total' },
      { title: 'Stores (events)', data: 'stores', render: dash },
      { title: 'Walk-ins', data: 'walkIns', render: count },
      { title: 'Views', data: 'views', render: count },
      { title: 'Wishlist +', data: 'wishlistAdds', render: count },
      { title: 'Wishlist −', data: 'wishlistRemoves', render: count },
      { title: 'Cart +', data: 'cartAdds', render: count },
      { title: 'Cart −', data: 'cartRemoves', render: count },
      { title: 'Purchases', data: 'purchases', render: count },
      { title: 'Purchase Value', data: 'purchaseValue', render: (v) => (v == null ? '—' : money(v)) },
      { title: 'Returns / Exch. / Buyback', data: 'returns', render: count },
      { title: 'Bill Changes', data: 'billChanges', render: count },
      { title: 'Other', data: 'other', render: count },
      { title: 'Last Activity', data: 'lastAt', render: dateTime },
    ];
  }, [from, to]);

  return (
    <RemoteDataTable
      endpoint={`/api/customer-events${query ? `?${query}` : ''}`}
      columns={columns}
      header={(data) => <Summary data={data} />}
      emptyMessage="No customer events for this store and period."
    />
  );
}

export default function CustomerEventsPage() {
  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Customer Events</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Event counts per customer across all stores (or the one picked), with the store each event happened at.
        Same events as the Activity Log. &ldquo;Bill changes&rdquo; are payments, amount edits and cancellations on
        existing bills; &ldquo;Other&rdquo; covers carts left unpaid, quantity changes, carts checked out and profile
        edits. Tap a customer to see their timeline.
      </p>
      <Suspense>
        <FilterBar />
        <WebEngageDownload />
        <CustomerEventsTable />
      </Suspense>
    </div>
  );
}
