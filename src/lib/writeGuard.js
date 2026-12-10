// src/lib/writeGuard.js
//
// Extra checks for routes that CHANGE data (on top of requireAdminSession).
// The session cookie is SameSite=Lax, which already keeps it off cross-site
// POST/PATCH/DELETE; requiring a JSON body and a same-host Origin (when the
// browser sends one) closes the rest of the cross-site-request gap.

/** @returns {Response | null} a 4xx Response to return, or null to proceed */
export function rejectUnsafeWrite(request) {
  const origin = request.headers.get('origin');
  if (origin) {
    let originHost = null;
    try { originHost = new URL(origin).host; } catch { /* unparseable -> rejected below */ }
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
    if (!originHost || originHost !== host) {
      return Response.json({ error: 'Cross-site request refused.' }, { status: 403 });
    }
  }
  if (request.method !== 'DELETE' && !(request.headers.get('content-type') ?? '').includes('application/json')) {
    return Response.json({ error: 'Send JSON.' }, { status: 415 });
  }
  return null;
}
