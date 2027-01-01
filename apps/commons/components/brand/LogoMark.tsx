import { DOUBLE_ARCH, SINGLE_ARCH } from "./paths";

// The smallest width the double arch is drawn at (arch redesign FRD, FR-14).
export const SMALLEST_DOUBLE = 20;

// The mark in one colour, the text colour around it. Always hidden from
// screen readers: the link or heading that holds it has the name.
export function LogoMark({ width = 32, className }: { width?: number; className?: string }) {
  const double = width >= SMALLEST_DOUBLE;
  return <svg
    viewBox={double ? "0 0 32 22" : "0 0 16 16"}
    width={width}
    height={double ? (width * 22) / 32 : width}
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
    className={`shrink-0 ${className ?? ""}`}
  >
    <path d={double ? DOUBLE_ARCH : SINGLE_ARCH} />
  </svg>;
}
