type ActionError = { message?: string; data?: { code?: string } | null } | null;

// The server's own words for send later and reminder errors (time bounds,
// limits, "already sent"), or a fallback. Input validation errors arrive as
// JSON and are replaced by the fallback.
export function schedulingError(error: ActionError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Please wait a moment before trying again.";
  if (code === "UNAUTHORIZED") return "Your session ended. Sign in again to continue.";
  const message = error.message?.trim() ?? "";
  if ((code === "BAD_REQUEST" || code === "CONFLICT" || code === "NOT_FOUND" || code === "FORBIDDEN") && message && !/^[[{]/.test(message)) return message;
  return fallback;
}
