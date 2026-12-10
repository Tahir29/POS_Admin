import { requireAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { parseDayRange } from '@/lib/dayRange';
import { LIVE_CHECK_FAILED } from '@/lib/liveCustomers';
import { buildWebEngageEvents, toApiJson, toCsv } from '@/lib/webengageExport';

// Download the admin's records as WebEngage events (lib/webengageExport.js).
//   ?from=&to=      date range, same as every other page (default today)
//   ?all=1          all time instead
//   ?format=csv     spreadsheet (default) — or json: WebEngage API bodies
// All stores always: WebEngage has no store dimension of its own.
export async function GET(request) {
  const authError = await requireAdminSession();
  if (authError) return authError;

  const params = new URL(request.url).searchParams;
  const all = params.get('all') === '1';
  const range = all ? { from: null, to: null, fromDay: 'all', toDay: 'time' } : parseDayRange(params);
  if (range.error) return Response.json({ error: range.error }, { status: 400 });
  const format = params.get('format') === 'json' ? 'json' : 'csv';

  let result;
  try {
    result = await buildWebEngageEvents(await getDb(), { from: range.from, to: range.to });
  } catch (err) {
    console.error('[webengage-export]', err?.message ?? err);
    return Response.json({ error: LIVE_CHECK_FAILED }, { status: 502 });
  }

  const name = `webengage-events_${range.fromDay}_${range.toDay}.${format}`;
  const body = format === 'json' ? toApiJson(result.events) : toCsv(result.events);
  return new Response(body, {
    headers: {
      'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
      'X-Events': String(result.events.length),
      'X-Skipped-No-Mobile': String(result.skipped),
      'X-Walk-Ins-Loaded': String(result.walkInsLoaded),
    },
  });
}
