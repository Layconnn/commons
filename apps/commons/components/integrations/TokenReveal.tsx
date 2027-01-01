"use client";

// A secret shown once, with Copy and a warning (H7 FR-32, FR-45, FR-64): API
// tokens, webhook signing secrets and SCIM tokens. Row 6 replaces this body.
export function TokenReveal({ label, secret, onDone }: {
  label: string;
  secret: string;
  onDone: () => void;
}) {
  void label; void secret; void onDone;
  return null;
}
