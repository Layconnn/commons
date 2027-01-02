"use client";

import { useState } from "react";

import type { BoardColumn } from "@repo/validators/task";
import { ActionModal } from "@/components/common/ActionModal";
import { SelectField } from "@/components/work/RowFields";
import { columnKey, type BoardSpot } from "@/lib/work/board";

// Move a card (work FRD, F9.3, FR-35, FR-36): every move the board offers by
// dragging, from the card's menu (WCAG 2.5.7): another column, or the top or
// bottom of any. The board shows the move at once and says so if it fails.
export function MoveDialog({ title, name, columns, current, onMove, onClose }: {
  title: string;
  name: string;
  columns: readonly BoardColumn[];
  current: BoardSpot;
  onMove: (spot: BoardSpot) => void;
  onClose: () => void;
}) {
  const [column, setColumn] = useState(current.column);
  const [place, setPlace] = useState("top");
  const size = columns.find((candidate) => columnKey(candidate.value) === column)?.cards.length ?? 0;
  return <ActionModal title={title} description={name} confirmLabel="Move" onClose={onClose} onConfirm={() => { onMove({ column, index: place === "top" ? 0 : size }); onClose(); }}>
    <div className="space-y-4">
      <SelectField label="Column" value={column} onChange={setColumn} options={columns.map((candidate) => ({ value: columnKey(candidate.value), label: `${candidate.label} (${candidate.count})` }))} />
      <SelectField label="Place" value={place} onChange={setPlace} options={[{ value: "top", label: "Top of the column" }, { value: "bottom", label: "Bottom of the column" }]} />
    </div>
  </ActionModal>;
}
