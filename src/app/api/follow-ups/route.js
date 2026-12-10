import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { LIVE_CHECK_FAILED } from '@/lib/liveCustomers';
import { FollowUpInputError, createList, listLists } from '@/lib/followUps/lists';

// Head-office follow-up lists — see lib/followUps/lists.js.
//   GET   every list with its totals
//   POST  { reason, from, to, lapsedDays, storeIds, title, note, dueDate, excludeKeys, assignUnassignedTo }

export const maxDuration = 60;

export async function GET() {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  try {
    return Response.json({ lists: await listLists(await getDb()) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/follow-ups] GET', err);
    return Response.json({ error: 'Could not load the lists.' }, { status: 500 });
  }
}

export async function POST(request) {
  const session = await getAdminSession();
  if (!session) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const refused = rejectUnsafeWrite(request);
  if (refused) return refused;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  try {
    const result = await createList(await getDb(), body ?? {}, session.username);
    return Response.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    if (err instanceof FollowUpInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/follow-ups] POST', err?.message ?? err);
    return Response.json({ error: /OrnaVerse|fetch|LIVE/i.test(String(err?.message)) ? LIVE_CHECK_FAILED : 'Could not create the list.' }, { status: 502 });
  }
}
