"use client";

import Link from "next/link";
import { useState } from "react";

import type { DatabaseRow, PropertyDef, PropertyValue } from "@repo/validators/database";
import type { PageMeta } from "@repo/validators/page";
import { useDatabase, useDatabaseActions, useDatabasePickers, useDatabaseRow } from "@/hooks/useDatabase";
import { PROPERTY_TYPE_LABELS, isReadOnlyType } from "@/lib/pages/database/values";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { CellDisplay, CellEditor, editsInPanel } from "./CellEditors";
import { PropertyIcon } from "./PropertyIcon";
import { databaseError, rowHref } from "./databaseUI";

// A database row opened as a page (knowledge FRD, F11 step 3; FR-46): its
// properties above the editor, each editable in place by the database's
// editors. The title is the page's own title (the header). Live:
// database.changed and page.changed refetch the row (lib/live/rules.ts).
export type RowPropertiesProps = { page: PageMeta };

export function RowProperties({ page }: RowPropertiesProps) {
  const database = useDatabase(page.databaseId);
  const row = useDatabaseRow(page.databaseId, page.id);
  if (!page.databaseId || !database.data || !row.data) return null;
  return <RowPropertiesBody page={page} databaseId={page.databaseId} row={row.data} />;
}

function RowPropertiesBody({ page, databaseId, row }: { page: PageMeta; databaseId: string; row: DatabaseRow }) {
  const database = useDatabase(databaseId).data!;
  const actions = useDatabaseActions(databaseId);
  const pickers = useDatabasePickers(page.workspaceId);
  const [editing, setEditing] = useState<string | null>(null);
  const canEdit = database.canEdit && !page.archivedAt;
  const properties = database.schema.properties.filter((property) => property.type !== "title");
  const error = databaseError(actions.setCell.error, "That change didn't save. Please try again.");

  const commit = (property: PropertyDef, value: PropertyValue | null) => {
    setEditing(null);
    actions.setCell.mutate({ rowId: row.id, propertyId: property.id, value });
  };

  return <section aria-label="Properties" className="mb-8 flex flex-col gap-1 border-b border-border-subtle pb-6">
    <p className="mb-2 text-xs text-text-muted">
      In <Link href={rowHref(page.workspaceId, databaseId)} className="font-medium text-brand-link underline-offset-2 hover:underline">{database.icon ? `${database.icon} ` : ""}{pageTitleOrUntitled(database.title)}</Link>
    </p>
    {properties.length ? <dl className="flex flex-col">
      {properties.map((property) => {
        const cell = row.cells[property.id];
        const editable = canEdit && !isReadOnlyType(property.type);
        const isEditing = editing === property.id;
        return <div key={property.id} className="grid grid-cols-[minmax(7rem,11rem)_1fr] items-start gap-3 py-1">
          <dt className="flex min-h-9 items-center gap-1.5 text-sm text-text-muted">
            <PropertyIcon type={property.type} /><span className="truncate">{property.name}</span><span className="sr-only">, {PROPERTY_TYPE_LABELS[property.type]}</span>
          </dt>
          <dd className="relative min-w-0">
            {isEditing && !editsInPanel(property.type)
              ? <CellEditor property={property} cell={cell} pickers={pickers} onCancel={() => setEditing(null)} onCommit={(value) => commit(property, value)} />
              : <button
                type="button"
                disabled={!editable}
                aria-label={property.name}
                aria-describedby={`row-value-${property.id}`}
                onClick={() => {
                  if (property.type === "checkbox") commit(property, { type: "checkbox", value: !(cell?.type === "checkbox" && cell.value) });
                  else setEditing(property.id);
                }}
                className="flex min-h-9 pointer-coarse:min-h-11 w-full min-w-0 items-center rounded-lg px-2 text-left text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span id={`row-value-${property.id}`} className="min-w-0 flex-1">
                  {cell ? <CellDisplay property={property} cell={cell} /> : <span className="text-text-muted">{editable ? "Empty" : "—"}</span>}
                </span>
              </button>}
            {isEditing && editsInPanel(property.type)
              ? <CellEditor property={property} cell={cell} pickers={pickers} onCancel={() => setEditing(null)} onCommit={(value) => commit(property, value)} />
              : null}
          </dd>
        </div>;
      })}
    </dl> : <p className="text-sm text-text-secondary">This database has only a title. Add properties from the database&apos;s table.</p>}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
  </section>;
}
