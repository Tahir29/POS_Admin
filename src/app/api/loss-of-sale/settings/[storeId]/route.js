import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { LossOfSaleInputError, updateStore } from '@/lib/lossOfSale';

// One store's loss of sale switch (see lib/lossOfSale.js).
//   PATCH  { enabled }

export async function PATCH(request, { params }) {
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
  const { storeId } = await params;
  try {
    await updateStore(await getDb(), storeId, { enabled: body?.enabled }, session.username);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof LossOfSaleInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/loss-of-sale/settings/store] PATCH', err);
    return Response.json({ error: 'Could not save the store.' }, { status: 500 });
  }
}
