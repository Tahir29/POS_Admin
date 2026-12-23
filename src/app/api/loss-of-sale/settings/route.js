import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { LossOfSaleInputError, getSettings, setMaster } from '@/lib/lossOfSale';

// Loss of sale settings: master switch + every store (see lib/lossOfSale.js).

export async function GET() {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  try {
    return Response.json(await getSettings(await getDb()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/loss-of-sale/settings] GET', err);
    return Response.json({ error: 'Could not load the loss of sale settings.' }, { status: 500 });
  }
}

/** { master: boolean } — the switch for every store at once. */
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
    await setMaster(await getDb(), body?.master, session.username);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof LossOfSaleInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/loss-of-sale/settings] PATCH', err);
    return Response.json({ error: 'Could not save the master switch.' }, { status: 500 });
  }
}
