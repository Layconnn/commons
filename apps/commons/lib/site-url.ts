// The address of this site, without a slash at the end, for what must be a whole
// address: the sitemap, structured data and a citation. Falls back as Next.js
// does for metadata: Vercel's address, then localhost.
export function siteUrl(): string {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return (process.env.NEXT_PUBLIC_APP_URL || (vercel ? `https://${vercel}` : "http://localhost:3000")).replace(/\/+$/, "");
}
