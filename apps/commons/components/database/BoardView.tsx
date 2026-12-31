"use client";

import { Menu, Portal } from "@chakra-ui/react";
import Link from "next/link";
import { ArrowRightLeft, GripVertical, Plus } from "lucide-react";
import { useState, type DragEvent } from "react";

import type { DatabaseInfo, DatabaseRow, DatabaseViewDef, PropertyDef, PropertyValue } from "@repo/validators/database";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import type { DatabaseActions, DatabasePickers } from "@/hooks/useDatabase";
import { GROUPABLE_TYPES } from "@/lib/pages/database/values";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { CellDisplay, OptionChip } from "./CellEditors";
import { compactFieldClasses, iconButtonClasses, rowHref } from "./databaseUI";

// The board view (knowledge FRD, F11 step 4; FR-49): rows grouped by a
// select, person or checkbox property, one column per value (in option
// order) plus "No value". Moving a card sets the property: drag it to a
// column, or use Move to… from its menu (the keyboard path). Cards show the
// title and up to three chosen properties.

export type BoardViewProps = {
  workspaceId: string;
  info: DatabaseInfo;
  view: DatabaseViewDef;
  rows: DatabaseRow[];
  canEdit: boolean;
  actions: DatabaseActions;
  pickers: DatabasePickers;
  onCommit: (row: DatabaseRow, property: PropertyDef, value: PropertyValue | null) => void;
  onAdd: (values: Record<string, PropertyValue | null>) => void;
  onAddProperty: () => void;
};

export type BoardColumn = { key: string; label: string; value: PropertyValue | null; color?: Parameters<typeof OptionChip>[0]["color"] };

const NO_VALUE = "__none";

// The board's columns for its grouping property.
export function boardColumns(property: PropertyDef, rows: readonly DatabaseRow[]): BoardColumn[] {
  if (property.type === "checkbox") {
    return [
      { key: "true", label: "Checked", value: { type: "checkbox", value: true } },
      { key: "false", label: "Not checked", value: { type: "checkbox", value: false } },
    ];
  }
  if (property.type === "select") {
    return [
      ...(property.options ?? []).map((option) => ({ key: option.id, label: option.label, color: option.color, value: { type: "select" as const, value: option.id } })),
      { key: NO_VALUE, label: "No value", value: null },
    ];
  }
  // Person: everyone who holds a card, by name.
  const people = new Map<string, string>();
  for (const row of rows) {
    const cell = row.cells[property.id];
    if (cell?.type === "personView") people.set(cell.value, cell.label);
  }
  return [
    ...[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, label]) => ({ key: id, label, value: { type: "person" as const, value: id } })),
    { key: NO_VALUE, label: "No value", value: null },
  ];
}

// Which column a row's card sits in.
export function columnKeyOf(property: PropertyDef, row: DatabaseRow): string {
  const cell = row.cells[property.id];
  if (property.type === "checkbox") return cell?.type === "checkbox" && cell.value ? "true" : "false";
  if (cell?.type === "select") return (property.options ?? []).some((option) => option.id === cell.value) ? cell.value : NO_VALUE;
  if (cell?.type === "personView") return cell.value;
  return NO_VALUE;
}

const itemClasses = `${menuItemClasses} cursor-pointer`;

export function BoardView({ workspaceId, info, view, rows, canEdit, actions, pickers, onCommit, onAdd, onAddProperty }: BoardViewProps) {
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const group = info.schema.properties.find((property) => property.id === view.groupBy && GROUPABLE_TYPES.includes(property.type));
  const groupable = info.schema.properties.filter((property) => GROUPABLE_TYPES.includes(property.type));

  if (!group) {
    return <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border p-6">
      <p className="text-sm text-text-secondary">{groupable.length ? "Choose a select, person or checkbox property to group this board by." : "A board groups rows by a select, person or checkbox property. Add one to start."}</p>
      {canEdit && groupable.length ? <label className="flex items-center gap-2 text-sm text-text-primary">Group by
        <select defaultValue="" onChange={(event) => event.target.value && actions.updateView.mutate({ viewId: view.id, groupBy: event.target.value })} className={compactFieldClasses}>
          <option value="" disabled>Choose a property</option>
          {groupable.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
        </select>
      </label> : null}
      {canEdit && !groupable.length ? <button type="button" onClick={onAddProperty} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-hover"><Plus size={14} aria-hidden="true" /> Add a property</button> : null}
    </div>;
  }

  const columns = boardColumns(group, rows);
  const cardProps = view.cardProps.map((id) => info.schema.properties.find((property) => property.id === id)).filter((property): property is PropertyDef => Boolean(property)).slice(0, 3);
  // Move to… offers every member for a person board, not only those with cards.
  const destinations: BoardColumn[] = group.type === "person"
    ? [...pickers.members.map((member) => ({ key: member.id, label: member.label, value: { type: "person" as const, value: member.id } })), { key: NO_VALUE, label: "No value", value: null }]
    : columns;

  const moveTo = (row: DatabaseRow, column: BoardColumn) => {
    if (columnKeyOf(group, row) === column.key) return;
    onCommit(row, group, column.value);
  };

  const onDrop = (event: DragEvent, column: BoardColumn) => {
    event.preventDefault();
    setDropTarget(null);
    const row = rows.find((candidate) => candidate.id === event.dataTransfer.getData("text/x-commons-row"));
    if (row) moveTo(row, column);
  };

  // relative: visually hidden labels in columns past the edge stay inside the
  // scrolling region, so a phone never scrolls the page sideways (NFR-5).
  return <div role="region" aria-label={`${pageTitleOrUntitled(info.title)} board, grouped by ${group.name}`} tabIndex={0} className="relative flex gap-3 overflow-x-auto pb-2 focus-visible:outline-2 focus-visible:outline-focus-ring">
    {columns.map((column) => {
      const cards = rows.filter((row) => columnKeyOf(group, row) === column.key);
      const headingId = `board-${view.id}-${column.key}`;
      return <section
        key={column.key}
        aria-labelledby={headingId}
        onDragOver={(event) => { if (!canEdit) return; event.preventDefault(); setDropTarget(column.key); }}
        onDragLeave={() => setDropTarget((current) => (current === column.key ? null : current))}
        onDrop={(event) => canEdit && onDrop(event, column)}
        className={`flex w-72 shrink-0 flex-col gap-2 rounded-xl border p-2 transition-colors duration-150 ease-out ${dropTarget === column.key ? "border-focus-ring bg-surface-active" : "border-border-subtle bg-surface-subtle"}`}
      >
        <h3 id={headingId} className="flex min-h-8 items-center justify-between gap-2 px-1 text-xs font-medium text-text-secondary">
          <span className="min-w-0 truncate">{column.color ? <OptionChip label={column.label} color={column.color} /> : column.label}</span>
          <span className="tabular-nums text-text-muted" aria-label={`${cards.length} ${cards.length === 1 ? "card" : "cards"}`}>{cards.length}</span>
        </h3>
        <ul className="flex min-h-12 flex-col gap-2">
          {cards.map((row) => <li key={row.id}>
            <article
              aria-label={pageTitleOrUntitled(row.title)}
              draggable={canEdit}
              onDragStart={(event) => { event.dataTransfer.setData("text/x-commons-row", row.id); event.dataTransfer.effectAllowed = "move"; }}
              className="canopy-lift group flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface p-2.5 shadow-card"
            >
              <div className="flex items-start gap-1.5">
                {canEdit ? <GripVertical size={14} aria-hidden="true" className="mt-0.5 shrink-0 cursor-grab text-text-muted" /> : null}
                <Link href={rowHref(workspaceId, row.id)} className={`min-w-0 flex-1 break-words text-[0.8125rem] font-medium hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring ${row.title.trim() ? "text-text-primary" : "text-text-muted"}`}>
                  {row.icon ? <span aria-hidden="true" className="mr-1">{row.icon}</span> : null}{pageTitleOrUntitled(row.title)}
                </Link>
                {canEdit ? <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
                  <Menu.Trigger asChild>
                    <button type="button" aria-label={`Move ${pageTitleOrUntitled(row.title)} to…`} className={`${iconButtonClasses} !size-7`}><ArrowRightLeft size={13} aria-hidden="true" /></button>
                  </Menu.Trigger>
                  <Portal>
                    <Menu.Positioner className="z-50">
                      <Menu.Content unstyled className={`${floatPanelClasses} max-h-72 min-w-44 overflow-y-auto p-1`}>
                        <Menu.ItemGroup>
                          <Menu.ItemGroupLabel className="px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Move to</Menu.ItemGroupLabel>
                          {destinations.map((destination) => <Menu.Item key={destination.key} value={destination.key} disabled={columnKeyOf(group, row) === destination.key} onSelect={() => moveTo(row, destination)} unstyled className={`${itemClasses} data-[disabled]:opacity-50`}>
                            {destination.label}
                          </Menu.Item>)}
                        </Menu.ItemGroup>
                      </Menu.Content>
                    </Menu.Positioner>
                  </Portal>
                </Menu.Root> : null}
              </div>
              {cardProps.length ? <dl className="flex flex-col gap-1">
                {cardProps.map((property) => {
                  const cell = property.type === "title" ? null : row.cells[property.id];
                  if (!cell) return null;
                  return <div key={property.id} className="flex min-w-0 items-center gap-2 text-xs text-text-secondary">
                    <dt className="sr-only">{property.name}</dt>
                    <dd className="min-w-0"><CellDisplay property={property} cell={cell} /></dd>
                  </div>;
                })}
              </dl> : null}
            </article>
          </li>)}
        </ul>
        {canEdit ? <button
          type="button"
          onClick={() => onAdd({ [group.id]: column.value })}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <Plus size={14} aria-hidden="true" /> New<span className="sr-only"> in {column.label}</span>
        </button> : null}
      </section>;
    })}
  </div>;
}
