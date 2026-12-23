import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { CatalogStockInputError, getSettings, updateSettings } from '@/lib/catalogStock';

// Catalogue stock settings: which OrnaVerse locations the POS catalogue counts as in stock (see lib/catalogStock.js).

export async function GET() {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  try {
    return Response.json(await getSettings(await getDb()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/catalog-stock/settings] GET', err);
    return Response.json({ error: 'Could not load the catalogue stock settings.' }, { status: 500 });
  }
}

/** { enabled?: boolean, locations?: string[], exemptCompanyIds?: number[] } */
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
    if (err instanceof CatalogStockInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/catalog-stock/settings] PATCH', err);
    return Response.json({ error: 'Could not save the catalogue stock settings.' }, { status: 500 });
  }
}
