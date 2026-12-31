"use client";

import { Plus, X } from "lucide-react";

import { DATABASE_LIMITS, type DatabaseFilter, type DatabaseSchema, type FilterOp, type PropertyDef } from "@repo/validators/database";
import { Button } from "@/components/ui/Button";
import type { DatabasePickers } from "@/hooks/useDatabase";
import { DECISION_STATUS_LABELS, FILTER_OPS_BY_TYPE, FILTER_OP_LABELS, VALUELESS_OPS } from "@/lib/pages/database/values";

import { compactFieldClasses, iconButtonClasses } from "./databaseUI";

// A view's filters (knowledge FRD, FR-48): up to 10, all must match, each a
// property, an operator its type takes and a value. The server applies them
// (database.rows); editors' changes are saved to the shared view, readers'
// stay in their tab.

type FilterBarProps = {
  schema: DatabaseSchema;
  filters: DatabaseFilter[];
  pickers: DatabasePickers;
  onChange: (filters: DatabaseFilter[]) => void;
  // A note under the filters (readers: "Only you see these filters.").
  note?: string;
};

export function filterFor(property: PropertyDef): DatabaseFilter {
  return { propertyId: property.id, op: FILTER_OPS_BY_TYPE[property.type][0]!, value: property.type === "checkbox" ? true : null };
}

function ValueField({ property, filter, pickers, label, onValue }: {
  property: PropertyDef; filter: DatabaseFilter; pickers: DatabasePickers; label: string; onValue: (value: DatabaseFilter["value"]) => void;
}) {
  if (VALUELESS_OPS.includes(filter.op)) return null;
  const value = filter.value ?? "";
  const classes = `${compactFieldClasses} w-full sm:w-44`;
  switch (property.type) {
    case "number":
      return <input aria-label={label} type="number" step="any" value={value === null ? "" : String(value)} onChange={(event) => onValue(event.target.value === "" ? null : Number(event.target.value))} className={classes} />;
    case "select":
    case "multiSelect":
      return <select aria-label={label} value={String(value)} onChange={(event) => onValue(event.target.value || null)} className={classes}>
        <option value="">Choose an option</option>
        {(property.options ?? []).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>;
    case "person":
      return <select aria-label={label} value={String(value)} onChange={(event) => onValue(event.target.value || null)} className={classes}>
        <option value="">Choose a member</option>
        {pickers.members.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
      </select>;
    case "checkbox":
      return <select aria-label={label} value={value === false || value === "false" ? "false" : "true"} onChange={(event) => onValue(event.target.value === "true")} className={classes}>
        <option value="true">Checked</option>
        <option value="false">Not checked</option>
      </select>;
    case "decision":
      return <select aria-label={label} value={String(value)} onChange={(event) => onValue(event.target.value || null)} className={classes}>
        <option value="">Choose a status</option>
        {(Object.keys(DECISION_STATUS_LABELS) as (keyof typeof DECISION_STATUS_LABELS)[]).map((status) => <option key={status} value={status}>{DECISION_STATUS_LABELS[status]}</option>)}
      </select>;
    case "date":
    case "createdTime":
    case "lastEditedTime":
      return <input aria-label={label} type="date" value={String(value)} onChange={(event) => onValue(event.target.value || null)} className={classes} />;
    default:
      return <input aria-label={label} type="text" value={String(value)} maxLength={DATABASE_LIMITS.text} placeholder="Value" onChange={(event) => onValue(event.target.value)} className={classes} />;
  }
}

export function FilterBar({ schema, filters, pickers, onChange, note }: FilterBarProps) {
  const byId = new Map(schema.properties.map((property) => [property.id, property]));
  const replace = (index: number, next: DatabaseFilter) => onChange(filters.map((filter, at) => (at === index ? next : filter)));
  const first = schema.properties[0];
  return <section aria-label="Filters" className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-subtle p-3">
    {filters.length ? <ol className="flex flex-col gap-2">
      {filters.map((filter, index) => {
        const property = byId.get(filter.propertyId);
        if (!property) return null;
        const n = index + 1;
        return <li key={index} className="flex flex-wrap items-center gap-1.5">
          <span className="w-12 text-xs text-text-muted">{index === 0 ? "Where" : "and"}</span>
          <select aria-label={`Filter ${n} property`} value={property.id} onChange={(event) => { const next = byId.get(event.target.value); if (next) replace(index, filterFor(next)); }} className={`${compactFieldClasses} w-[calc(50%-2rem)] sm:w-40`}>
            {schema.properties.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
          </select>
          <select aria-label={`Filter ${n} condition`} value={filter.op} onChange={(event) => replace(index, { ...filter, op: event.target.value as FilterOp })} className={`${compactFieldClasses} w-[calc(50%-2rem)] sm:w-44`}>
            {FILTER_OPS_BY_TYPE[property.type].map((op) => <option key={op} value={op}>{FILTER_OP_LABELS[op]}</option>)}
          </select>
          <ValueField property={property} filter={filter} pickers={pickers} label={`Filter ${n} value`} onValue={(value) => replace(index, { ...filter, value })} />
          <button type="button" aria-label={`Remove filter ${n}`} onClick={() => onChange(filters.filter((_, at) => at !== index))} className={iconButtonClasses}><X size={14} aria-hidden="true" /></button>
        </li>;
      })}
    </ol> : <p className="text-xs text-text-muted">No filters. Every row shows.</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button size="sm" variant="ghost" disabled={!first || filters.length >= DATABASE_LIMITS.filters} onClick={() => first && onChange([...filters, filterFor(first)])}>
        <Plus size={14} aria-hidden="true" /> Add filter
      </Button>
      {note ? <p className="text-xs text-text-muted">{note}</p> : null}
    </div>
  </section>;
}
