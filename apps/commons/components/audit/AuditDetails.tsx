"use client";

import type { AuditEntry } from "@repo/validators/enterprise";

import { valueLabel, valueText } from "@/lib/enterprise/audit-filters";

// What an admin event keeps beyond its sentence (H7 FR-27): the changed
// values, the address and the device. Secrets were never stored.
export function AuditDetails({ details }: { details: NonNullable<AuditEntry["details"]> }) {
  const rows: Array<[string, string]> = [
    ...Object.entries(details.values ?? {}).map(([key, value]): [string, string] => [valueLabel(key), valueText(value)]),
    ["IP address", details.ip ?? "Not recorded"],
    ["Device", details.device ?? "Not recorded"],
  ];
  return <dl className="m-0 grid gap-x-8 gap-y-3 rounded-sm bg-surface-subtle px-4 py-3.5 sm:grid-cols-2 xl:grid-cols-3">
    {rows.map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="m-0 mt-0.5 wrap-anywhere text-sm text-text-primary">{value}</dd>
    </div>)}
  </dl>;
}
