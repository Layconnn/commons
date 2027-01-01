import type { MetadataRoute } from "next";

import { premisePath } from "@/lib/premises/name";
import { siteUrl } from "@/lib/site-url";
import { publishedPremises } from "@/server/premises/register";

// Every public page, and every published premise. The register is listed once
// something is in it. Asked for each time, so the build needs no database; the
// answer comes from the cache.
export const dynamic = "force-dynamic";

const PAGES = ["", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy", "/developers"];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = siteUrl();
  const premises = await publishedPremises();
  return [
    ...PAGES.map((path) => ({ url: `${site}${path}` })),
    ...(premises.length ? [{ url: `${site}/premises` }] : []),
    ...premises.map((premise) => ({ url: `${site}${premisePath(premise.number)}`, lastModified: premise.confirmedOn })),
  ];
}
