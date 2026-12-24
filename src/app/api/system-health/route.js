import { timingSafeEqual } from 'crypto';
import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { getOverview, runChecks } from '@/lib/systemHealth';

// System Health (lib/systemHealth.js).
//   GET  → { settings, latest, history } for the page.
//   POST → runs a check-up now (at most one every 45 seconds) and returns it. Allowed for a signed-in admin, or a
//          scheduler sending `Authorization: Bearer <CRON_SECRET>` so check-ups continue with the page closed.

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

function hasCronSecret(request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get('authorization') ?? '';
  if (!secret || !header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET() {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  try {
    return Response.json(await getOverview(await getDb()), { headers: noStore });
  } catch (err) {
    console.error('[api/system-health] GET', err);
    return Response.json({ error: 'Could not load System Health.' }, { status: 500 });
  }
}

export async function POST(request) {
  let force = false;
  if (!hasCronSecret(request)) {
    if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
    const refused = rejectUnsafeWrite(request);
    if (refused) return refused;
    // { force: true } from the page's "Check now" button skips the 45-second gap.
    force = (await request.json().catch(() => null))?.force === true;
  }
  try {
    const run = await runChecks(await getDb(), { force });
    if (!run) return Response.json({ error: 'System Health is switched off.' }, { status: 409 });
    return Response.json({ overall: run.overall, at: run.at }, { headers: noStore });
  } catch (err) {
    console.error('[api/system-health] POST', err);
    return Response.json({ error: 'The check-up could not run.' }, { status: 500 });
  }
}
