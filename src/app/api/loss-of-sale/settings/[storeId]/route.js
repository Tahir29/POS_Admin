import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { LossOfSaleInputError, getStoreScript, regenerateKey, updateStore } from '@/lib/lossOfSale';

// One store's loss of sale setup (see lib/lossOfSale.js).
//   GET    the store's Apps Script (with its webhook key) for its Google Form
//   PATCH  { enabled?, formUrl? }
//   POST   { action: 'regenerate-key' } — the old key stops working at once

/** This admin's own public address, for the webhook URL in the script. */
function originOf(request) {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const proto = request.headers.get('x-forwarded-proto') ?? (host?.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

function failed(err, what) {
  if (err instanceof LossOfSaleInputError) return Response.json({ error: err.message }, { status: 400 });
  console.error(`[api/loss-of-sale/settings/store] ${what}`, err);
  return Response.json({ error: `Could not ${what}.` }, { status: 500 });
}

export async function GET(request, { params }) {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const { storeId } = await params;
  try {
    return Response.json(await getStoreScript(await getDb(), storeId, originOf(request)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return failed(err, 'load the form script');
  }
}

async function readJson(request) {
  try {
    return { body: await request.json() };
  } catch {
    return { error: Response.json({ error: 'Invalid JSON body.' }, { status: 400 }) };
  }
}

export async function PATCH(request, { params }) {
  const session = await getAdminSession();
  if (!session) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const refused = rejectUnsafeWrite(request);
  if (refused) return refused;
  const { body, error } = await readJson(request);
  if (error) return error;

  const { storeId } = await params;
  try {
    await updateStore(await getDb(), storeId, { enabled: body?.enabled, formUrl: body?.formUrl }, session.username);
    return Response.json({ ok: true });
  } catch (err) {
    return failed(err, 'save the store');
  }
}

export async function POST(request, { params }) {
  const session = await getAdminSession();
  if (!session) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const refused = rejectUnsafeWrite(request);
  if (refused) return refused;
  const { body, error } = await readJson(request);
  if (error) return error;
  if (body?.action !== 'regenerate-key') return Response.json({ error: 'Unknown action.' }, { status: 400 });

  const { storeId } = await params;
  try {
    await regenerateKey(await getDb(), storeId, session.username);
    return Response.json({ ok: true });
  } catch (err) {
    return failed(err, 'make a new key');
  }
}
