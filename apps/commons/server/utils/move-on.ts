// How a callback sends the person on: a same-site page rather than an HTTP
// redirect, because the session cookies are SameSite=Strict, and a redirect
// chain that began at the provider would not carry them to the next page.
// Google and GitHub and a workspace's single sign-on share it.

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const literal = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");

// storage: what the page also hands the tab, such as its CSRF token after
// signing in (the cookie half is HttpOnly).
export function moveOn(to: string, cookies: string[], storage: Record<string, string | undefined> = {}): Response {
  const href = escapeHtml(to);
  const items = Object.entries(storage).filter((entry): entry is [string, string] => Boolean(entry[1]));
  const script = items.length
    ? `<script>try{${items.map(([key, value]) => `sessionStorage.setItem(${literal(key)},${literal(value)});`).join("")}}catch(e){}location.replace(${literal(to)})</script>`
    : "";
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8">${script ? "" : `<meta http-equiv="refresh" content="0;url=${href}">`}<title>Signing in · Commons</title>${script}</head><body><p>Signing in… <a href="${href}">Continue</a></p></body></html>`;
  return new Response(body, { status: 200, headers });
}
