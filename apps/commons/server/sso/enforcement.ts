import type { SignInMethod } from "../../app/generated/prisma/client";

// Require SSO (H7 TDD, Single sign-on; FRD FR-62). Password sign-in, Google
// and GitHub sign-in and "add a password" call this before a session starts.
// Row 1 allows everything (no workspace can require SSO yet); row 9 fills
// it: refuse a non-owner full member of a workspace with ssoRequired whose
// verified domains include their email's domain, with F9.4's message.
export async function assertSignInAllowed(userId: string, method: SignInMethod): Promise<void> {
  void userId; void method;
}
