"use client";

import { ArrowRightLeft, ArrowUpDown, ArrowUpRight, Link2, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";

import type { DatabaseRow } from "@repo/validators/database";
import { ActionModal } from "@/components/common/ActionModal";
import type { RowAction } from "@/components/ui/RowMenu";
import { SelectField, TextField, type SelectOption } from "@/components/work/RowFields";
import { useCopyLink } from "@/components/work/useCopyLink";
import type { DatabaseActions } from "@/hooks/useDatabase";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { databaseError, rowHref } from "./databaseUI";

// Everything a person can do to a database row, from the table and the board,
// each change in its own dialog. Cells are changed in the grid itself.

type Place = { key: string; label: string };
type Kind = "rename" | "move" | "trash";

export const databaseRowName = (row: Pick<DatabaseRow, "title">) => pageTitleOrUntitled(row.title);

export function useRowMenu({ workspaceId, canEdit, actions, titleId, move }: {
  workspaceId: string;
  canEdit: boolean;
  actions: DatabaseActions;
  /** The title property, which Rename changes. */
  titleId: string | undefined;
  /** Where a row can go: up or down in the table, another column on the board. Absent when rows cannot move. */
  move?: { label: string; current: (row: DatabaseRow) => string | null; places: (row: DatabaseRow) => Place[]; onMove: (row: DatabaseRow, key: string) => void };
}) {
  const [dialog, setDialog] = useState<{ kind: Kind; row: DatabaseRow } | null>(null);
  const { copyLink, notice } = useCopyLink();
  const close = () => setDialog(null);
  return {
    actions: (row: DatabaseRow): RowAction[] => [
      { key: "open", label: "Open as page", icon: ArrowUpRight, href: rowHref(workspaceId, row.id) },
      ...(canEdit && titleId ? [{ key: "rename", label: "Rename", icon: Pencil, onSelect: () => setDialog({ kind: "rename" as const, row }) }] : []),
      ...(canEdit && move && move.places(row).length ? [{ key: "move", label: move.label, icon: move.label === "Move row" ? ArrowUpDown : ArrowRightLeft, onSelect: () => setDialog({ kind: "move" as const, row }) }] : []),
      { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(rowHref(workspaceId, row.id)) },
      ...(canEdit ? [{ key: "trash", label: "Move to trash", icon: Trash2, danger: true, onSelect: () => setDialog({ kind: "trash" as const, row }) }] : []),
    ],
    /** Put once beside the table or board. */
    dialogs: <>
      {notice}
      {dialog?.kind === "rename" && titleId ? <RenameDialog row={dialog.row} titleId={titleId} actions={actions} onClose={close} /> : null}
      {dialog?.kind === "move" && move ? <MoveDialog row={dialog.row} title={move.label} current={move.current(dialog.row)} places={move.places(dialog.row)} onMove={move.onMove} onClose={close} /> : null}
      {dialog?.kind === "trash" ? <TrashDialog row={dialog.row} actions={actions} onClose={close} /> : null}
    </>,
  };
}

type DialogProps = { row: DatabaseRow; onClose: () => void };
const FAILED = "That change didn't save. Please try again.";

function RenameDialog({ row, titleId, actions, onClose }: DialogProps & { titleId: string; actions: DatabaseActions }) {
  const [title, setTitle] = useState(row.title);
  const [sent, setSent] = useState(false);
  return <ActionModal title="Rename row" confirmLabel="Save" busy={actions.setCell.isPending} error={sent ? databaseError(actions.setCell.error, FAILED) : null} onClose={onClose}
    onConfirm={() => { setSent(true); actions.setCell.mutate({ rowId: row.id, propertyId: titleId, value: { type: "text", value: title.trim() } }, { onSuccess: onClose }); }}>
    <TextField label="Title" value={title} onChange={setTitle} />
  </ActionModal>;
}

function MoveDialog({ row, title, current, places, onMove, onClose }: DialogProps & { title: string; current: string | null; places: Place[]; onMove: (row: DatabaseRow, key: string) => void }) {
  const [place, setPlace] = useState(current ?? places[0]?.key ?? "");
  const options: SelectOption[] = places.map((item) => ({ value: item.key, label: item.label }));
  return <ActionModal title={title} description={databaseRowName(row)} confirmLabel="Move" disabled={place === current} onClose={onClose} onConfirm={() => { onMove(row, place); onClose(); }}>
    <SelectField label="Move to" value={place} onChange={setPlace} options={options} />
  </ActionModal>;
}

function TrashDialog({ row, actions, onClose }: DialogProps & { actions: DatabaseActions }) {
  const [sent, setSent] = useState(false);
  return <ActionModal title="Move this row to the trash?" description={<>“{databaseRowName(row)}” and its page leave this database. You can restore it from the trash.</>} confirmLabel="Move to trash" busyLabel="Moving…" danger
    busy={actions.trashRow.isPending} error={sent ? databaseError(actions.trashRow.error, FAILED) : null} onClose={onClose}
    onConfirm={() => { setSent(true); actions.trashRow.mutate({ pageId: row.id }, { onSuccess: onClose }); }} />;
}
