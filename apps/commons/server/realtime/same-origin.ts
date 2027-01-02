// Whether a cookie-signed POST came from a Commons page (the presence beacon,
// real time TDD, APIs). Browsers send Sec-Fetch-Site and Origin with
// sendBeacon; another site's request is refused, so it can't change what
// others see of a member.
export function sameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (!origin) return site === "same-origin";
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
