"use client";

// "Continue with SSO" on the sign-in and sign-up forms (H7 FR-58). Row 9
// replaces this body (a button that is not a submit, and the email step).
export function SsoButton({ intent, disabled }: { intent: "login" | "register"; disabled?: boolean }) {
  void intent; void disabled;
  return null;
}
