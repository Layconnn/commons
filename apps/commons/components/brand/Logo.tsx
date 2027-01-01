import Link, { type LinkProps } from "next/link";

import { LogoMark } from "./LogoMark";

// The mark and the wordmark (arch redesign FRD, FR-10). The gap is wider than
// the clear space the mark needs, one pier: an eighth of its width.
export function Logo({ width = 32, className }: { width?: number; className?: string }) {
  return <span className={`inline-flex items-center gap-2.5 font-serif text-[1.1875rem] leading-none font-semibold ${className ?? ""}`}>
    <LogoMark width={width} />
    <span>Commons</span>
  </span>;
}

// The logo as a link home. Its name is its visible text plus a hidden "home",
// so voice control can say "Commons" (WCAG 2.5.3) and it is read once.
export function LogoLink({ href = "/", width, className, ...link }: { width?: number; className?: string } & Partial<LinkProps>) {
  return <Link href={href} {...link} className={`inline-flex min-h-11 w-fit items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring ${className ?? ""}`}>
    <Logo width={width} /><span className="sr-only"> home</span>
  </Link>;
}
