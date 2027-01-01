import type { ReactNode } from "react";

import { jsonLd } from "@/lib/premises/structured-data";
import { PREMISES_LICENSE } from "@/lib/premises/name";

export const link = "underline decoration-1 underline-offset-[5px] hover:decoration-2";

// The publisher's own page. Opens in this tab, as every link here does.
export function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} rel="noopener" className={`${link} wrap-anywhere`}>{children}</a>;
}

// The register is open data (premises/LICENSE.md).
export function OpenData() {
  return <p>
    Open data, licensed under <a href={PREMISES_LICENSE.url} rel="license noopener" className={link}>{PREMISES_LICENSE.name} (CC BY 4.0)</a>. Share and adapt it, also commercially, if you give credit with a link: &ldquo;{PREMISES_LICENSE.attribution}&rdquo;.
  </p>;
}

export function StructuredData({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(data) }} />;
}
