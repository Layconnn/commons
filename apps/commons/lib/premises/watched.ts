import { CHECKS_LIVE } from "./release";

type Checked = { answer: "HOLDS" | "NO_LONGER"; checkKind: string | null };

// Why a premise may not stand in public as "Still true", or null. Someone must
// be watching it: the daily checks run, and it has one (FR-10; TDD, "Settling a
// finding"). One that is no longer true is settled and needs no watching.
export function unwatched(premise: Checked, checksLive: boolean = CHECKS_LIVE): string | null {
  if (premise.answer !== "HOLDS") return null;
  if (!checksLive) return "This is still true, and nobody is watching it yet. It can be published when the daily checks start.";
  return premise.checkKind ? null : "This is still true, and it has no daily check. Add one to its file first.";
}
