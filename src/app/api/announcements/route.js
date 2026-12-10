import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { AnnouncementInputError, createAnnouncement, listAnnouncements } from '@/lib/announcements';

// Store announcements shown on the POS dashboard — see lib/announcements.js.

export async function GET() {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const db = await getDb();
  return Response.json({ rows: await listAnnouncements(db) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request) {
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
    const id = await createAnnouncement(await getDb(), body ?? {}, session.username);
    return Response.json({ ok: true, id }, { status: 201 });
  } catch (err) {
    if (err instanceof AnnouncementInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/announcements] POST', err);
    return Response.json({ error: 'Could not save the announcement.' }, { status: 500 });
  }
}
