import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { SystemHealthInputError, updateSettings } from '@/lib/systemHealth';

/** PATCH { enabled?: boolean, posUrl?: string } — the System Health switch and the POS address it checks. */
export async function PATCH(request) {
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
    await updateSettings(await getDb(), body ?? {}, session.username);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof SystemHealthInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/system-health/settings] PATCH', err);
    return Response.json({ error: 'Could not save the System Health settings.' }, { status: 500 });
  }
}
