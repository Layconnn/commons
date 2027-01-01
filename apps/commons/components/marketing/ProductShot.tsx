import Image from "next/image";

// A real screenshot of Commons behind a hairline (landing pages PRD, FR-4).
// Both themes ship; CSS shows the one matching data-theme, and the hidden one
// leaves the accessibility tree with display: none. The outer layer drifts with
// scroll (landing motion FRD, FR-4). `phoneCrop` shows a phone the record's own
// column, at a size that can be read, instead of the whole screen in miniature.
// `topOnly` leaves out the empty lower half of a short screen.
export function ProductShot({ name, alt, eager = false, phoneCrop = false, topOnly = false }: { name: "home" | "decision" | "discussion" | "replaced" | "revisions" | "search" | "history" | "sessions"; alt: string; eager?: boolean; phoneCrop?: boolean; topOnly?: boolean }) {
  const image = `block w-full rounded-sm border border-text-primary ${phoneCrop ? "aspect-[4/5] h-auto object-cover object-[91%_0] sm:aspect-auto" : topOnly ? "aspect-[9/4] h-auto object-cover object-top" : "h-auto"}`;
  const loading = eager ? "eager" : "lazy";
  const sizes = phoneCrop ? "(min-width: 640px) 100vw, 200vw" : "(min-width: 1180px) 1116px, 100vw";
  return <div className="mk-parallax">
    <Image src={`/landing/${name}-light.png`} alt={alt} width={1440} height={900} sizes={sizes} loading={loading} className={`mk-only-light ${image}`} />
    <Image src={`/landing/${name}-dark.png`} alt={alt} width={1440} height={900} sizes={sizes} loading={loading} className={`mk-only-dark ${image}`} />
  </div>;
}
