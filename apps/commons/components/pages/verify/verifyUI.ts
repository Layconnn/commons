// Errors from verifying, in words a member can act on (knowledge FRD, F13).
// The server's own message is shown for refusals it explains (no owner, a
// date out of range, a private page or one in the trash); anything else gets
// a general line.
type VerifyErrorLike = { message: string; data?: { code?: string } | null } | null | undefined;

export const VERIFY_DATE_PROBLEM = "Choose a date from tomorrow up to two years ahead.";

export function verifyError(error: VerifyErrorLike): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "BAD_REQUEST" || code === "FORBIDDEN" || code === "CONFLICT") return error.message;
  if (code === "NOT_FOUND") return "This page doesn't exist or you don't have access to it.";
  if (code === "TOO_MANY_REQUESTS") return "Too many changes at once. Wait a moment and try again.";
  return "Could not save the verification. Please try again.";
}
