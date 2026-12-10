import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { TargetInputError, currentIstMonth, getMonthTargets, parseMonth, saveMonthTargets } from '@/lib/targets';

// Monthly store targets shown on the POS dashboard — see lib/targets.js.
//   GET ?month=YYYY-MM   every store's targets, versions, the POS's latest progress and the change log
//   PUT { month, changes: [{ companyId, version, targets: { metric: number|null } }] }

export async function GET(request) {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  let month;
  try {
    month = parseMonth(new URL(request.url).searchParams.get('month') || currentIstMonth());
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
  try {
    const data = await getMonthTargets(await getDb(), month);
    return Response.json({ ...data, currentMonth: currentIstMonth() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/targets] GET', err);
    return Response.json({ error: 'Could not load targets.' }, { status: 500 });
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
    const month = parseMonth(body?.month);
    const result = await saveMonthTargets(await getDb(), month, body?.changes, session.username);
    return Response.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof TargetInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/targets] PUT', err);
    return Response.json({ error: 'Could not save the targets.' }, { status: 500 });
  }
}
