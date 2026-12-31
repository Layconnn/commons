"use client";

import { Menu, Portal } from "@chakra-ui/react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ExternalLink, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import type { DatabaseInfo, DatabaseRow, DatabaseViewDef, PropertyDef, PropertyValue } from "@repo/validators/database";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import type { DatabaseActions, DatabasePickers } from "@/hooks/useDatabase";
import { PROPERTY_TYPE_LABELS, isReadOnlyType } from "@/lib/pages/database/values";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { CellDisplay, CellEditor, editsInPanel } from "./CellEditors";
import { PropertyIcon } from "./PropertyIcon";
import { PropertyMenu } from "./PropertyMenu";
import { iconButtonClasses, rowHref } from "./databaseUI";

// The table view (knowledge FRD, F11 step 3; FR-46, FR-48; NFR-4, NFR-5): an
// ARIA grid with one column per visible property. One cell is in the tab
// order at a time; arrows, Home and End move; Enter (or F2) edits, Escape
// cancels, Space or Enter ticks a checkbox; Alt+Shift+Up/Down moves a row
// while no sort applies. Wide tables scroll inside their own region.

export type TableViewProps = {
  workspaceId: string;
  info: DatabaseInfo;
  view: DatabaseViewDef;
  rows: DatabaseRow[];
  canEdit: boolean;
  // Rows can be moved by hand only while no sort applies (FR-46).
  sorted: boolean;
  actions: DatabaseActions;
  pickers: DatabasePickers;
  onCommit: (row: DatabaseRow, property: PropertyDef, value: PropertyValue | null) => void;
  onMove: (row: DatabaseRow, direction: "up" | "down") => void;
  onSort: (propertyId: string, direction: "asc" | "desc") => void;
  onFilter: (propertyId: string) => void;
  onHide: (propertyId: string) => void;
  onAddProperty: () => void;
  // A row to start editing the title of (a row just added).
  editTitleOf?: string | null;
};

type Spot = { row: number; col: number };

export function visibleProperties(info: DatabaseInfo, view: DatabaseViewDef): PropertyDef[] {
  const title = info.schema.properties.find((property) => property.type === "title");
  const rest = info.schema.properties.filter((property) => property.type !== "title" && !view.hidden.includes(property.id));
  return title ? [title, ...rest] : rest;
}

export function TableView(props: TableViewProps) {
  const { workspaceId, info, view, rows, canEdit, sorted, actions, pickers, onCommit, onMove, onSort, onFilter, onHide, onAddProperty, editTitleOf } = props;
  const columns = visibleProperties(info, view);
  const actionsCol = columns.length;
  const [active, setActive] = useState<Spot>({ row: rows.length ? 1 : 0, col: 0 });
  const [editing, setEditing] = useState<{ rowId: string; propertyId: string } | null>(null);
  const grid = useRef<HTMLTableElement>(null);
  const focusAfterEdit = useRef(false);

  const maxRow = rows.length;
  const spot = { row: Math.min(active.row, maxRow), col: Math.min(active.col, actionsCol) };

  const cellAt = (at: Spot) => grid.current?.querySelector<HTMLElement>(`[data-cell="${at.row}:${at.col}"]`);
  // Every cell is rendered, so focus moves at once (keys typed quickly follow it).
  const focusSpot = (at: Spot) => { setActive(at); cellAt(at)?.focus(); };

  // Back to the cell once an edit ends, so the keyboard carries on from it.
  useEffect(() => {
    if (editing || !focusAfterEdit.current) return;
    focusAfterEdit.current = false;
    cellAt(spot)?.focus();
  });

  // A row just added: edit its title as soon as it shows.
  const [startedFor, setStartedFor] = useState<string | null>(null);
  if (editTitleOf && editTitleOf !== startedFor && canEdit) {
    const index = rows.findIndex((row) => row.id === editTitleOf);
    const title = columns.findIndex((property) => property.type === "title");
    if (index >= 0 && title >= 0) {
      setStartedFor(editTitleOf);
      setActive({ row: index + 1, col: title });
      setEditing({ rowId: editTitleOf, propertyId: columns[title]!.id });
    }
  }

  const editable = (property: PropertyDef) => canEdit && !isReadOnlyType(property.type);

  const startEdit = (row: DatabaseRow, property: PropertyDef) => {
    if (!editable(property)) return;
    if (property.type === "checkbox") {
      const cell = row.cells[property.id];
      onCommit(row, property, { type: "checkbox", value: !(cell?.type === "checkbox" && cell.value) });
      return;
    }
    setEditing({ rowId: row.id, propertyId: property.id });
  };

  const endEdit = () => { focusAfterEdit.current = true; setEditing(null); };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (editing) return;
    const target = event.target as HTMLElement;
    if (!target.dataset.cell) return;
    const { row, col } = spot;
    const record = row > 0 ? rows[row - 1] : undefined;
    const property = col < actionsCol ? columns[col] : undefined;
    if (event.altKey && event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      if (record && canEdit && !sorted) onMove(record, event.key === "ArrowUp" ? "up" : "down");
      return;
    }
    const moves: Record<string, Spot> = {
      ArrowUp: { row: Math.max(0, row - 1), col },
      ArrowDown: { row: Math.min(maxRow, row + 1), col },
      ArrowLeft: { row, col: Math.max(0, col - 1) },
      ArrowRight: { row, col: Math.min(actionsCol, col + 1) },
      Home: event.ctrlKey ? { row: 0, col: 0 } : { row, col: 0 },
      End: event.ctrlKey ? { row: maxRow, col: actionsCol } : { row, col: actionsCol },
    };
    if (event.key in moves) { event.preventDefault(); focusSpot(moves[event.key]!); return; }
    if (event.key === "Enter" || event.key === "F2" || (event.key === " " && property?.type === "checkbox")) {
      event.preventDefault();
      // Header cells and the row menu open what they hold.
      if (row === 0 || col === actionsCol) { target.querySelector<HTMLElement>("button, a")?.click(); return; }
      if (record && property) startEdit(record, property);
    }
  };

  const tabIndexOf = (row: number, col: number) => (spot.row === row && spot.col === col ? 0 : -1);
  const label = `${pageTitleOrUntitled(info.title)} table`;

  return <div role="region" aria-label={label} className="relative overflow-x-auto rounded-xl border border-border-subtle bg-surface">
    <table ref={grid} role="grid" aria-label={label} aria-rowcount={rows.length + 1} aria-colcount={columns.length + 1} onKeyDown={onKeyDown} className="w-full min-w-max border-collapse text-[0.8125rem]">
      <thead>
        <tr role="row" aria-rowindex={1} className="border-b border-border-subtle bg-surface-subtle">
          {columns.map((property, col) => <th
            key={property.id}
            role="columnheader"
            scope="col"
            data-cell={`0:${col}`}
            tabIndex={tabIndexOf(0, col)}
            onFocus={() => setActive({ row: 0, col })}
            className={`h-10 px-1.5 text-left align-middle font-normal focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring ${property.type === "title" ? "min-w-56" : "min-w-40"}`}
          >
            <PropertyMenu
              databaseId={info.id}
              property={property}
              canEdit={canEdit}
              actions={actions}
              onSort={(direction) => onSort(property.id, direction)}
              onFilter={() => onFilter(property.id)}
              onHide={() => onHide(property.id)}
            >
              <PropertyIcon type={property.type} />
              <span className="truncate">{property.name}</span>
              <span className="sr-only">, {PROPERTY_TYPE_LABELS[property.type]}</span>
            </PropertyMenu>
          </th>)}
          <th
            role="columnheader"
            scope="col"
            data-cell={`0:${actionsCol}`}
            tabIndex={tabIndexOf(0, actionsCol)}
            onFocus={() => setActive({ row: 0, col: actionsCol })}
            className="w-12 px-1.5 text-left align-middle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
          >
            {canEdit ? <button type="button" tabIndex={-1} aria-label="Add a property" onClick={onAddProperty} className={iconButtonClasses}><Plus size={15} aria-hidden="true" /></button>
              : <span className="sr-only">Row actions</span>}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((record, index) => {
          const rowNumber = index + 1;
          return <tr key={record.id} role="row" aria-rowindex={rowNumber + 1} className="canopy-row border-b border-border-subtle last:border-b-0 hover:bg-surface-subtle">
            {columns.map((property, col) => {
              const isEditing = editing?.rowId === record.id && editing.propertyId === property.id;
              const isTitle = property.type === "title";
              const cell = isTitle ? null : record.cells[property.id];
              const empty = isTitle ? !record.title.trim() : !cell;
              return <td
                key={property.id}
                role="gridcell"
                data-cell={`${rowNumber}:${col}`}
                tabIndex={isEditing ? -1 : tabIndexOf(rowNumber, col)}
                aria-readonly={!editable(property) || undefined}
                onFocus={(event) => { if (event.target === event.currentTarget) setActive({ row: rowNumber, col }); }}
                onClick={(event) => {
                  if (isEditing || (event.target as HTMLElement).closest("a")) return;
                  setActive({ row: rowNumber, col });
                  startEdit(record, property);
                }}
                className={`relative h-10 max-w-80 px-2.5 align-middle text-text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring ${editable(property) ? "cursor-pointer" : ""}`}
              >
                {isEditing && !editsInPanel(property.type)
                  ? <CellEditor property={property} cell={cell} title={record.title} pickers={pickers} onCancel={endEdit} onCommit={(value) => { endEdit(); onCommit(record, property, value); }} />
                  : isTitle
                    ? <span className="flex min-w-0 items-center gap-2">
                      {record.icon ? <span aria-hidden="true">{record.icon}</span> : null}
                      <span className={`truncate font-medium ${empty ? "text-text-muted" : ""}`}>{pageTitleOrUntitled(record.title)}</span>
                    </span>
                    : empty ? <span className="sr-only">Empty</span> : <CellDisplay property={property} cell={cell} />}
                {isEditing && editsInPanel(property.type)
                  ? <CellEditor property={property} cell={cell} pickers={pickers} onCancel={endEdit} onCommit={(value) => { endEdit(); onCommit(record, property, value); }} />
                  : null}
              </td>;
            })}
            <td
              role="gridcell"
              data-cell={`${rowNumber}:${actionsCol}`}
              tabIndex={tabIndexOf(rowNumber, actionsCol)}
              onFocus={(event) => { if (event.target === event.currentTarget) setActive({ row: rowNumber, col: actionsCol }); }}
              className="w-12 px-1.5 align-middle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
            >
              <RowMenu workspaceId={workspaceId} row={record} canEdit={canEdit} canMove={canEdit && !sorted} first={index === 0} last={index === rows.length - 1} actions={actions} onMove={onMove} />
            </td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}

const itemClasses = `${menuItemClasses} cursor-pointer`;

// A row's menu: open it as a page, move it (no sort), move it to the trash.
export function RowMenu({ workspaceId, row, canEdit, canMove, first, last, actions, onMove }: {
  workspaceId: string; row: DatabaseRow; canEdit: boolean; canMove: boolean; first: boolean; last: boolean; actions: DatabaseActions;
  onMove: (row: DatabaseRow, direction: "up" | "down") => void;
}) {
  const name = pageTitleOrUntitled(row.title);
  return <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
    <Menu.Trigger asChild>
      <button type="button" tabIndex={-1} aria-label={`Actions for ${name}`} className={iconButtonClasses}><MoreHorizontal size={15} aria-hidden="true" /></button>
    </Menu.Trigger>
    <Portal>
      <Menu.Positioner className="z-50">
        <Menu.Content unstyled className={`${floatPanelClasses} min-w-48 p-1`}>
          <Menu.Item value="open" asChild unstyled className={itemClasses}>
            <Link href={rowHref(workspaceId, row.id)}><ExternalLink size={14} aria-hidden="true" /> Open as page</Link>
          </Menu.Item>
          {canMove ? <Menu.Item value="up" disabled={first} onSelect={() => onMove(row, "up")} unstyled className={`${itemClasses} data-[disabled]:opacity-50`}><ArrowUp size={14} aria-hidden="true" /> Move up</Menu.Item> : null}
          {canMove ? <Menu.Item value="down" disabled={last} onSelect={() => onMove(row, "down")} unstyled className={`${itemClasses} data-[disabled]:opacity-50`}><ArrowDown size={14} aria-hidden="true" /> Move down</Menu.Item> : null}
          {canEdit ? <Menu.Item value="trash" onSelect={() => actions.trashRow.mutate({ pageId: row.id })} unstyled className={`${itemClasses} !text-danger`}><Trash2 size={14} aria-hidden="true" /> Move to trash</Menu.Item> : null}
        </Menu.Content>
      </Menu.Positioner>
    </Portal>
  </Menu.Root>;
}
