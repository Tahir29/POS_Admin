// Small fetch helper for the Loss of Sale page: JSON in/out, and a sign-in redirect on 401.
export async function callApi(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, {
    method,
    cache: 'no-store',
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (res.status === 401 && typeof window !== 'undefined') {
    window.location.href = new URL('/login', window.location.origin).href;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/** "Lucira Jewelry JM Road Pune · PN1" */
export const storeLabel = (name, code) => [name ?? 'Unknown store', code].filter(Boolean).join(' · ');
