import type { AuditEntry, AuditExportFormat } from "@repo/validators/enterprise";

import { toCsv } from "../pages/csv";

// The audit log as a file (H7 FRD, FR-29; TDD, Audit log): CSV (RFC 4180,
// UTF-8 with a byte order mark so spreadsheets read names correctly, cells
// that look like formulas made harmless) or JSON Lines, one entry a line with
// the same fields. Used by the download route, and by the sweep for large
// exports and the workspace export (row 11).

// An entry with the values an export carries: an admin event's details, or
// the small snapshot an activity event keeps (titles, names and roles).
export type AuditExportEntry = Omit<AuditEntry, "at"> & { at: Date | string; values: Record<string, unknown> | null };

export const AUDIT_CSV_COLUMNS = [
  "time UTC", "actor", "actor id", "role", "teams", "via", "token or import", "action",
  "item type", "item id", "item label", "details", "IP", "device",
] as const;

const BOM = "\uFEFF";

// The role at the time for admin events; activity events know only today's,
// marked so.
export function exportedRole(actor: Pick<AuditEntry["actor"], "role" | "roleNow">): string | null {
  if (actor.role) return actor.role;
  return actor.roleNow ? `${actor.roleNow} (now)` : null;
}

function fields(entry: AuditExportEntry) {
  return {
    time: new Date(entry.at).toISOString(),
    actor: entry.actor.label,
    actorId: entry.actor.id,
    role: exportedRole(entry.actor),
    teams: entry.actor.teams.map((team) => team.handle),
    via: entry.via.kind,
    tokenOrImport: entry.via.label,
    action: entry.action,
    itemType: entry.target.type,
    itemId: entry.target.id,
    itemLabel: entry.target.label,
    details: entry.values,
    ip: entry.details?.ip ?? null,
    device: entry.details?.device ?? null,
  };
}

export function auditCsvRow(entry: AuditExportEntry): string[] {
  const row = fields(entry);
  return [
    row.time, row.actor, row.actorId ?? "", row.role ?? "", row.teams.join(" "), row.via, row.tokenOrImport ?? "", row.action,
    row.itemType, row.itemId ?? "", row.itemLabel ?? "", row.details ? JSON.stringify(row.details) : "", row.ip ?? "", row.device ?? "",
  ];
}

// What a file starts with, before any entry.
export function auditFileStart(format: AuditExportFormat): string {
  return format === "csv" ? BOM + toCsv([AUDIT_CSV_COLUMNS]) : "";
}

export function auditFileRows(format: AuditExportFormat, entries: readonly AuditExportEntry[]): string {
  if (!entries.length) return "";
  return format === "csv" ? toCsv(entries.map(auditCsvRow)) : entries.map((entry) => `${JSON.stringify(fields(entry))}\n`).join("");
}

export const AUDIT_FILE_TYPES: Readonly<Record<AuditExportFormat, string>> = {
  csv: "text/csv; charset=utf-8",
  jsonl: "application/x-ndjson; charset=utf-8",
};

export function auditFileName(workspaceSlug: string, format: AuditExportFormat, at: Date): string {
  return `${workspaceSlug}-audit-log-${at.toISOString().slice(0, 10)}.${format}`;
}
