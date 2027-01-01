"use client";

import { useRef, useState } from "react";

// "while P-0031 holds" and its address, to paste beside the code (FR-6). When
// the clipboard is refused, the text is selected for the person to copy.
export function CiteIt({ text, site, path }: { text: string; site: string; path: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${text}\n${site}${path}`);
      setSaid("Copied.");
    } catch {
      if (ref.current) window.getSelection()?.selectAllChildren(ref.current);
      setSaid("Your browser did not allow copying. The text is selected, so you can copy it yourself.");
    }
  };
  return <>
    <pre ref={ref} className="m-0 [font-family:var(--font-courier-prime),'Courier_New',monospace] rounded-sm bg-sidebar px-[22px] py-5 text-[17px] leading-[1.5] whitespace-pre-wrap text-stone wrap-anywhere">{text}{"\n"}{site}<wbr /><span className="whitespace-nowrap">{path}</span></pre>
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <button type="button" onClick={copy} className="mk-press inline-flex min-h-11 items-center rounded-sm border border-control-border bg-[var(--mk-card)] px-4 text-base font-semibold text-[var(--mk-ink)]">Copy</button>
      <p role="status" className="text-base text-[var(--mk-muted)]">{said}</p>
    </div>
  </>;
}
