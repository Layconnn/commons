"use client";

import { Link2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import type { RowAction } from "@/components/ui/RowMenu";

// What a list says after an action that has no dialog ("Link copied."), or
// once a dialog has closed. It sits at the foot of the window for a few
// seconds, so the list never moves, and is read aloud.
const SHOWN_MS = 4_000;

export function useListNotice() {
  const [said, setSaid] = useState<{ text: string } | null>(null);
  const say = useCallback((text: string) => setSaid({ text }), []);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const copyLink = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      say("Link copied.");
    } catch {
      say("Could not copy the link. Open it and copy it from the address bar.");
    }
  }, [say]);
  const copyAction = useCallback((path: string): RowAction => ({ key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(path) }), [copyLink]);

  const notice = <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-20 z-40 flex justify-center lg:bottom-6">
    {said ? <p className="m-0 max-w-full truncate rounded-sm border border-control-border bg-surface px-4 py-2.5 text-sm text-text-primary shadow-float">{said.text}</p> : null}
  </div>;
  return { say, copyAction, notice };
}
