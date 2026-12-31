"use client";

import type { AiFeature } from "@repo/validators/intelligence";

// Helpful / Not helpful on one AI output, with the reason menu (H6 FRD, FR-9).
// Row 1 stub with the final props: renders nothing. Row 2 fills it.
export function AiFeedback({ usageId, feature }: { usageId: string | null; feature: AiFeature }) {
  void usageId;
  void feature;
  return null;
}
