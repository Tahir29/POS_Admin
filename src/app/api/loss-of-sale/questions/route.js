import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { LossOfSaleInputError, getQuestions, saveQuestions } from '@/lib/lossOfSale';
import { QuestionsInputError } from '@/lib/lossOfSaleQuestions';

// The loss of sale questions — one set for every store (see lib/lossOfSaleQuestions.js).
//   GET  the current set (the defaults until one is saved)
//   PUT  { questions, version } — version is the one loaded, so two editors never overwrite each other

export async function GET() {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  try {
    return Response.json(await getQuestions(await getDb()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/loss-of-sale/questions] GET', err);
    return Response.json({ error: 'Could not load the questions.' }, { status: 500 });
  }
}

export async function PUT(request) {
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
    return Response.json(await saveQuestions(await getDb(), { questions: body?.questions, version: body?.version }, session.username));
  } catch (err) {
    if (err instanceof QuestionsInputError) return Response.json({ error: err.message }, { status: 400 });
    if (err instanceof LossOfSaleInputError) return Response.json({ error: err.message }, { status: 409 });
    console.error('[api/loss-of-sale/questions] PUT', err);
    return Response.json({ error: 'Could not save the questions.' }, { status: 500 });
  }
}
