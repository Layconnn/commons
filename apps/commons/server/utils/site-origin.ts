import { env } from "../env";

// The site's own address, for the return URLs registered at Google, GitHub
// and a workspace's identity provider (each must match exactly).
export function siteOrigin(headers: Headers): string {
  if (env.NEXT_PUBLIC_APP_URL) return env.NEXT_PUBLIC_APP_URL;
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3000";
  const proto = headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
