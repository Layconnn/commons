// Removes API, workspace and SCIM tokens and webhook signing secrets from
// text that leaves the server as a log line or an error report (H7 FRD,
// FR-32, NFR-3). Kept free of imports: the error reporter uses it.
export const TOKEN_REDACT_PATTERN = /cmns_(?:pat|ws|scim)_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}|whsec_[A-Za-z0-9+/=_-]{16,}/g;

export function redactTokens(text: string): string {
  return text.replace(TOKEN_REDACT_PATTERN, (match) => (match.startsWith("whsec_") ? "whsec_[redacted]" : "cmns_[redacted]"));
}

// Every string inside a report's plain objects and arrays, in place. Other
// objects (the reporter's own) are left alone; a cycle is visited once.
export function redactReport<T>(report: T, seen = new WeakSet<object>()): T {
  if (typeof report !== "object" || report === null || seen.has(report)) return report;
  const prototype = Object.getPrototypeOf(report) as unknown;
  if (!Array.isArray(report) && prototype !== Object.prototype && prototype !== null) return report;
  seen.add(report);
  const values = report as Record<string, unknown>;
  for (const key of Object.keys(values)) {
    const value = values[key];
    if (typeof value === "string") values[key] = redactTokens(value);
    else redactReport(value, seen);
  }
  return report;
}
