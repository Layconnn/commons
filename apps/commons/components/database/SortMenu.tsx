"use client";

import { Plus, X } from "lucide-react";

import { DATABASE_LIMITS, type DatabaseSchema, type DatabaseSort } from "@repo/validators/database";
import { Button } from "@/components/ui/Button";

import { compactFieldClasses, iconButtonClasses } from "./databaseUI";

// A view's sorts (knowledge FRD, FR-48): up to 3, applied in order on the
// server; rows without a value come last. While a sort applies, rows can't
// be reordered by hand (FR-46).

type SortMenuProps = {
  schema: DatabaseSchema;
  sorts: DatabaseSort[];
  onChange: (sorts: DatabaseSort[]) => void;
  note?: string;
};

export function SortMenu({ schema, sorts, onChange, note }: SortMenuProps) {
  const used = new Set(sorts.map((sort) => sort.propertyId));
  const nextProperty = schema.properties.find((property) => !used.has(property.id));
  const replace = (index: number, next: DatabaseSort) => onChange(sorts.map((sort, at) => (at === index ? next : sort)));
  return <section aria-label="Sorts" className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-subtle p-3">
    {sorts.length ? <ol className="flex flex-col gap-2">
      {sorts.map((sort, index) => {
        const n = index + 1;
        return <li key={`${sort.propertyId}-${index}`} className="flex flex-wrap items-center gap-1.5">
          <span className="w-12 text-xs text-text-muted">{index === 0 ? "Sort by" : "then"}</span>
          <select aria-label={`Sort ${n} property`} value={sort.propertyId} onChange={(event) => replace(index, { ...sort, propertyId: event.target.value })} className={`${compactFieldClasses} w-[calc(50%-2rem)] sm:w-44`}>
            {schema.properties.filter((property) => property.id === sort.propertyId || !used.has(property.id)).map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
          </select>
          <select aria-label={`Sort ${n} direction`} value={sort.direction} onChange={(event) => replace(index, { ...sort, direction: event.target.value as DatabaseSort["direction"] })} className={`${compactFieldClasses} w-[calc(50%-2rem)] sm:w-36`}>
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
          <button type="button" aria-label={`Remove sort ${n}`} onClick={() => onChange(sorts.filter((_, at) => at !== index))} className={iconButtonClasses}><X size={14} aria-hidden="true" /></button>
        </li>;
      })}
    </ol> : <p className="text-xs text-text-muted">No sorts. Rows keep their own order, and you can move them.</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button size="sm" variant="ghost" disabled={!nextProperty || sorts.length >= DATABASE_LIMITS.sorts} onClick={() => nextProperty && onChange([...sorts, { propertyId: nextProperty.id, direction: "asc" }])}>
        <Plus size={14} aria-hidden="true" /> Add sort
      </Button>
      {note ? <p className="text-xs text-text-muted">{note}</p> : null}
    </div>
  </section>;
}
