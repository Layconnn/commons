"use client";

import { useEffect, useRef, useState } from "react";

// "Copy link" in the work lists' menus: needs no dialog, so a short note says
// it worked. Put `notice` once on the page. A link that
// starts with "/" is in Commons.
export function useCopyLink() {
  const [note, setNote] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copyLink = async (link: string) => {
    let words = "Link copied";
    try {
      await navigator.clipboard.writeText(link.startsWith("/") ? `${window.location.origin}${link}` : link);
    } catch {
      words = "The link could not be copied";
    }
    setNote(words);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNote(""), 2_500);
  };
  const notice = <p aria-live="polite" className={note ? "canopy-pop fixed bottom-6 left-1/2 z-50 m-0 -translate-x-1/2 whitespace-nowrap rounded-sm border border-control-border bg-surface px-4 py-2.5 text-sm text-text-primary shadow-float" : "sr-only"}>{note}</p>;
  return { copyLink, notice };
}
