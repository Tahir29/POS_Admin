import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { getList, setListStatus } from '@/lib/followUps/lists';

// One follow-up list: GET its results; PATCH { status: 'closed'|'active' } takes it off (or back onto) the POS.

export async function GET(request, { params }) {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const { id } = await params;
  try {
    const list = await getList(await getDb(), id);
    if (!list) return Response.json({ error: 'List not found.' }, { status: 404 });
    return Response.json(list, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/follow-ups/:id] GET', err);
    return Response.json({ error: 'Could not load the list.' }, { status: 500 });
  }
}

export async function PATCH(request, { params }) {
  const session = await getAdminSession();
  if (!session) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const refused = rejectUnsafeWrite(request);
  if (refused) return refused;

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const ok = await setListStatus(await getDb(), id, body?.status, session.username);
  if (!ok) return Response.json({ error: 'List not found.' }, { status: 404 });
  return Response.json({ ok: true });
}
