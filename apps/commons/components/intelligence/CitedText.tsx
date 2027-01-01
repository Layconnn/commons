"use client";

import type { CitedText as CitedTextValue, SourceView } from "@repo/validators/intelligence";

// Model text as plain text with numbered citation links named
// "Source n: <title>" (H6 FRD, FR-11, FR-12, NFR-5, NFR-12). No Markdown, no
// HTML, no auto-linked URLs: React renders the text as text, and links come
// only from the sources Commons built. A number without a source is dropped.
export function CitedText({ value, sources, as = "p" }: { value: CitedTextValue; sources: SourceView[]; as?: "p" | "li" | "span" }) {
  const Tag = as;
  const cited = [...new Set(value.cites)]
    .map((n) => sources.find((source) => source.n === n))
    .filter((source): source is SourceView => Boolean(source));
  return <Tag className={as === "span" ? undefined : "m-0 text-sm leading-6 text-text-primary"}>
    {value.text}
    {cited.length ? <span className="ml-1 inline-flex flex-wrap gap-0.5 align-baseline">
      {cited.map((source) => <a
        key={source.n}
        href={source.href}
        aria-label={`Source ${source.n}: ${source.title}`}
        title={source.title}
        className="inline-grid min-w-[1.375rem] place-items-center rounded-[5px] bg-callout px-1 font-mono text-[11px] leading-[1.125rem] text-brand-link no-underline hover:bg-surface-active hover:text-brand-link-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring"
      >{source.n}</a>)}
    </span> : null}
  </Tag>;
}
