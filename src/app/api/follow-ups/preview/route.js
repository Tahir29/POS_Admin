import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { LIVE_CHECK_FAILED } from '@/lib/liveCustomers';
import { FollowUpInputError, previewList } from '@/lib/followUps/lists';

// Who a new list would include right now, and why others were left out. Changes nothing (POST only so the
// parameters travel as JSON).
export const maxDuration = 60;

export async function POST(request) {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const refused = rejectUnsafeWrite(request);
  if (refused) return refused;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  try {
    return Response.json(await previewList(await getDb(), body ?? {}), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof FollowUpInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/follow-ups/preview]', err?.message ?? err);
    return Response.json({ error: LIVE_CHECK_FAILED }, { status: 502 });
  }
}
