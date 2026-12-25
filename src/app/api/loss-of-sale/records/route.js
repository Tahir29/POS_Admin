import { requireAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { parseDayRange, parseStore } from '@/lib/dayRange';
import { listRecords } from '@/lib/lossOfSale';

// Loss of sale forms filled in on the POS, for the admin-wide date range and ?store=.
export async function GET(request) {
  const authError = await requireAdminSession();
  if (authError) return authError;
  const params = new URL(request.url).searchParams;
  const range = parseDayRange(params);
  if (range.error) return Response.json({ error: range.error }, { status: 400 });
  try {
    const rows = await listRecords(await getDb(), { from: range.from, to: range.to, store: parseStore(params) });
    return Response.json({ rows }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/loss-of-sale/records]', err);
    return Response.json({ error: 'Could not load the loss of sale records.' }, { status: 500 });
  }
}
