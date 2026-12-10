import { getAdminSession } from '@/lib/requireAdminSession';
import { getDb } from '@/lib/mongo';
import { rejectUnsafeWrite } from '@/lib/writeGuard';
import { AnnouncementInputError, deleteAnnouncement, updateAnnouncement } from '@/lib/announcements';

// Edit / turn on-off / send again (PATCH) or delete (DELETE) one announcement.

export async function PATCH(request, { params }) {
  const session = await getAdminSession();
  if (!session) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const refused = rejectUnsafeWrite(request);
  if (refused) return refused;

  const { id } = await params;
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const found = await updateAnnouncement(await getDb(), id, body ?? {}, session.username);
    if (!found) return Response.json({ error: 'Announcement not found.' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof AnnouncementInputError) return Response.json({ error: err.message }, { status: 400 });
    console.error('[api/announcements] PATCH', err);
    return Response.json({ error: 'Could not update the announcement.' }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  if (!(await getAdminSession())) return Response.json({ error: 'Not authenticated' }, { status: 401 });
  const refused = rejectUnsafeWrite(request);
  if (refused) return refused;

  const { id } = await params;
  const deleted = await deleteAnnouncement(await getDb(), id);
  if (!deleted) return Response.json({ error: 'Announcement not found.' }, { status: 404 });
  return Response.json({ ok: true });
}
