"use client";

import { PanelRightOpen } from "lucide-react";
import Link from "next/link";
import { useState, type ComponentProps, type HTMLAttributes, type ReactNode } from "react";

import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";

import { RowButton, RowMenu, type RowAction } from "./RowMenu";

// Every list of items in the web app (docs/DESIGN_SYSTEM.md,
// "Lists of items"): one row an item, one line a row. A value too long for its column ends
// with an ellipsis and shows in full on hover and in "View details". A column
// that has no room leaves the row, never wraps, and is in the details too.
// Each row ends with its most used action and a menu of all of them.

/** The list's width, not the window's, from which a column shows. "details" is
 * only ever in "View details". */
export type ColumnFrom = "sm" | "md" | "lg" | "xl" | "2xl" | "details";

export type DataColumn<Row> = {
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** The value in "View details", when it says more than the cell. */
  detail?: (row: Row) => ReactNode;
  /** A width class, such as "w-32". The first column takes what is left. */
  width?: string;
  from?: ColumnFrom;
  align?: "right";
  /** Show no name above the column (a small icon or state). It is still read aloud. */
  quiet?: boolean;
};

const shown: Record<ColumnFrom, string> = {
  sm: "hidden @min-[30rem]:table-cell",
  md: "hidden @min-[42rem]:table-cell",
  lg: "hidden @min-[56rem]:table-cell",
  xl: "hidden @min-[70rem]:table-cell",
  "2xl": "hidden @min-[86rem]:table-cell",
  details: "hidden",
};

// Gives a cut-off value its full text on hover, and only then.
function showFull(event: { currentTarget: HTMLElement }) {
  const box = event.currentTarget;
  const text = box.scrollWidth > box.clientWidth ? box.textContent?.trim() : "";
  if (text) box.title = text; else box.removeAttribute("title");
}

export function DataTable<Row>({ label, columns, rows, rowKey, rowName, button, actions, details = true, hideHeader = false, rowProps, footer }: {
  /** What the table lists: "Members". */
  label: string;
  columns: [DataColumn<Row>, ...DataColumn<Row>[]];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** The item's name, for its buttons and its details. */
  rowName: (row: Row) => string;
  /** The most used action. It is a button where there is room, and always in the menu. */
  button?: (row: Row) => RowAction | null;
  /** Every other action, the destructive ones last. */
  actions?: (row: Row) => RowAction[];
  /** "View details" in the menu. Off when opening the item says more. */
  details?: boolean;
  /** For the later tables of a grouped list, which share the first one's columns. */
  hideHeader?: boolean;
  rowProps?: (row: Row) => HTMLAttributes<HTMLTableRowElement> & { [key: `data-${string}`]: string | undefined };
  footer?: ReactNode;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  // Follows the list, so an item that goes away closes its details.
  const open = openKey === null ? undefined : rows.find((row) => rowKey(row) === openKey);
  const hasButton = rows.some((row) => button?.(row));
  const hasMenu = details || Boolean(actions) || hasButton;

  return <div className="@container min-w-0">
    <table aria-label={label} className="w-full table-fixed border-collapse border-b border-border text-sm">
      <thead className={hideHeader ? "sr-only" : undefined}>
        <tr>
          {columns.map((column) => <th key={column.key} scope="col" className={`truncate py-2.5 pr-4 text-xs font-semibold text-text-secondary ${column.align === "right" ? "text-right" : "text-left"} ${column.width ?? ""} ${column.from ? shown[column.from] : ""}`}>
            {column.quiet ? <span className="sr-only">{column.header}</span> : column.header}
          </th>)}
          {hasMenu ? <th scope="col" className={hasButton ? "w-11 @min-[42rem]:w-52" : "w-11"}><span className="sr-only">Actions</span></th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const name = rowName(row);
          const first = button?.(row) ?? null;
          const menu = [
            ...(first ? [first] : []),
            ...(details ? [{ key: "details", label: "View details", icon: PanelRightOpen, onSelect: () => setOpenKey(rowKey(row)) }] : []),
            ...(actions?.(row) ?? []),
          ];
          const { className = "", ...rest } = rowProps?.(row) ?? {};
          return <tr key={rowKey(row)} className={`canopy-row h-14 border-t border-border hover:bg-surface-hover ${className}`} {...rest}>
            {columns.map((column, index) => {
              const Cell = index === 0 ? "th" : "td";
              return <Cell key={column.key} {...(index === 0 ? { scope: "row" as const } : {})} className={`py-1.5 pr-4 align-middle font-normal ${column.align === "right" ? "text-right tabular-nums" : "text-left"} ${index === 0 ? "text-text-primary" : "text-text-secondary"} ${column.from ? shown[column.from] : ""}`}>
                <div onMouseEnter={showFull} className="truncate">{column.cell(row)}</div>
              </Cell>;
            })}
            {hasMenu ? <td className="py-1.5 align-middle">
              <div className="flex items-center justify-end gap-1">
                {first ? <RowButton name={name} action={first} className="!hidden @min-[42rem]:!inline-flex" /> : null}
                <RowMenu name={name} actions={menu} />
              </div>
            </td> : null}
          </tr>;
        })}
      </tbody>
    </table>
    {footer}
    {open ? <DialogLayer><Modal title={rowName(open)} onClose={() => setOpenKey(null)}>
      <dl className="m-0 border-t border-border text-sm">
        {columns.slice(1).map((column) => <div key={column.key} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 border-b border-border py-3">
          <dt className="font-semibold text-text-secondary">{column.header}</dt>
          <dd className="m-0 min-w-0 wrap-anywhere text-text-primary">{(column.detail ?? column.cell)(open)}</dd>
        </div>)}
      </dl>
    </Modal></DialogLayer> : null}
  </div>;
}

// A name with a small picture or icon before it, and a quieter word after it,
// on one line. For a table's first column.
export function RowTitle({ icon, children, note }: { icon?: ReactNode; children: ReactNode; note?: ReactNode }) {
  return <span className="flex min-w-0 items-center gap-3">
    {icon ? <span className="grid shrink-0 place-items-center text-text-muted">{icon}</span> : null}
    <span className="min-w-0 truncate font-semibold">{children}</span>
    {note ? <span className="hidden min-w-0 shrink-[2] truncate text-text-muted @min-[42rem]:block">{note}</span> : null}
  </span>;
}

// The linked name of an item that opens, inside a RowTitle. Its focus ring is
// drawn inside, where the cut-off text can't hide it.
export function RowLink({ className = "", ...props }: ComponentProps<typeof Link>) {
  return <Link className={`block truncate rounded-sm hover:underline focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-focus-ring ${className}`} {...props} />;
}
