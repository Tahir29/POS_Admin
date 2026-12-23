import { requireAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { parseDayRange, parseStore } from '@/lib/dayRange';
import { listResponses } from '@/lib/lossOfSale';

// Google Form loss of sale responses for the admin-wide date range and ?store=.
export async function GET(request) {
  const authError = await requireAdminSession();
  if (authError) return authError;
  const params = new URL(request.url).searchParams;
  const range = parseDayRange(params);
  if (range.error) return Response.json({ error: range.error }, { status: 400 });
  try {
    const rows = await listResponses(await getDb(), { from: range.from, to: range.to, store: parseStore(params) });
    return Response.json({ rows }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/loss-of-sale/responses]', err);
    return Response.json({ error: 'Could not load the form responses.' }, { status: 500 });
  }
}
