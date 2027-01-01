import { AUDIT_RETENTION_DAYS, MESSAGE_RETENTION_DAYS } from "./limits";

// Retention periods in words and when they start (H7 FRD, FR-70, FR-73),
// shared by the Data page, its banner and the audit log.

export type MessageRetentionDays = (typeof MESSAGE_RETENTION_DAYS)[number];
export type AuditRetentionDays = (typeof AUDIT_RETENTION_DAYS)[number];

const YEARS: Readonly<Record<number, string>> = { 365: "1 year", 730: "2 years" };

// "30 days", "1 year", "forever".
export function retentionLabel(days: number | null): string {
  return days === null ? "forever" : YEARS[days] ?? `${days} days`;
}

// Whether a change keeps messages for less time than now.
export function isShorter(next: number | null, current: number | null): boolean {
  return next !== null && (current === null || next < current);
}

type Retention = { messageRetentionDays: number | null; retentionStartsAt: Date | string | null };

// When the first deletion will happen, while the 7 days' notice runs.
export function pendingStart(retention: Retention, now: Date): Date | null {
  if (retention.messageRetentionDays === null || retention.retentionStartsAt === null) return null;
  const starts = new Date(retention.retentionStartsAt);
  return starts.getTime() > now.getTime() ? starts : null;
}
