"use client";

import { useEffect, useState } from "react";

import { premiseListSchema, type PremiseEntry } from "@repo/validators/premise";
import type { MatchText } from "@/components/premises/writing/types";

// The public premises a decision form matches its text against, and the matcher
// (Public Premises TDD, "The list"). Both load when a form opens and not
// before; the list is asked for again every minute while it is open. The
// request says nothing about the person's text. When anything here fails there
// are no notices, and the form works as it does without them.

export const LIST_EVERY_MS = 60_000;
const NO_ENTRIES: PremiseEntry[] = [];
const noMatch: MatchText<PremiseEntry> = () => [];

type Loaded = { entries: PremiseEntry[]; match: MatchText<PremiseEntry> };
const NOTHING: Loaded = { entries: NO_ENTRIES, match: noMatch };

async function load(signal: AbortSignal): Promise<Loaded> {
  // no-cache: the browser asks with the ETag it has, and a 304 costs nothing.
  const response = await fetch("/api/premises/match", { cache: "no-cache", signal });
  if (!response.ok) throw new Error("The list of premises did not load.");
  const { entries } = premiseListSchema.parse(await response.json());
  if (!entries.length) return NOTHING;
  const { matchText } = await import("@/lib/premises/match/text");
  return { entries, match: matchText };
}

export function usePremiseList(enabled = true): Loaded {
  const [loaded, setLoaded] = useState(NOTHING);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      load(controller.signal).then(
        // The same list keeps its identity, so nothing is matched again.
        (next) => { if (!controller.signal.aborted) setLoaded((now) => (JSON.stringify(now.entries) === JSON.stringify(next.entries) ? now : next)); },
        () => undefined,
      );
    };
    refresh();
    const timer = setInterval(refresh, LIST_EVERY_MS);
    return () => { controller.abort(); clearInterval(timer); };
  }, [enabled]);
  return loaded;
}
