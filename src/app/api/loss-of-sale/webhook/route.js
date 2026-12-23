import { getDb } from '@/lib/mongo';
import { LossOfSaleInputError, ingestResponse, storeForKey } from '@/lib/lossOfSale';

// Called by the Apps Script on each store's loss of sale Google Form (lib/lossOfSale.js → scriptFor), never by a
// browser. No admin session: `Authorization: Bearer <store's webhook key>` is the authentication, and the key
// decides the store — a key can only ever add responses to its own store. Re-sending a response is harmless.

const MAX_BODY = 256 * 1024;

export async function POST(request) {
  const header = request.headers.get('authorization') ?? '';
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!key) return Response.json({ error: 'Missing key.' }, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: 'Response too large.' }, { status: 413 });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const db = await getDb();
    const owner = await storeForKey(db, key);
    if (!owner) return Response.json({ error: 'Unknown or replaced key — copy the current script from Lucira POS Admin.' }, { status: 401 });
    const { created } = await ingestResponse(db, owner.companyId, body);
    return Response.json({ ok: true, created }, { status: created ? 201 : 200 });
  } catch (err) {
    if (err instanceof LossOfSaleInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/loss-of-sale/webhook]', err);
    return Response.json({ error: 'Could not save the response.' }, { status: 500 });
  }
}
