"use client";

import type { DecisionCardView } from "@repo/validators/intelligence";

// A decision as a card (H6 FRD, FR-15, F4.2): number or question, status
// chip, owner, decided date, one-line reason, dissent and "Replaced by", from
// the database, never from model text.
// Row 1 stub with the final props: renders nothing. Row 2 fills it.
export function DecisionCard({ card }: { card: DecisionCardView }) {
  void card;
  return null;
}
