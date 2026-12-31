"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { ArrowDownToLine, ArrowRightLeft, ArrowUpToLine } from "lucide-react";

import type { BoardColumn } from "@repo/validators/task";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { columnKey, type BoardSpot } from "@/lib/work/board";

// Move to… (work FRD, F9.3, FR-35, FR-36): every move the board offers by
// dragging, as a menu (WCAG 2.5.7): another column (to its top), or the top
// or bottom of the card's own column.
export type MoveToMenuProps = {
  taskKey: string;
  columns: readonly BoardColumn[];
  current: BoardSpot;
  onMove: (spot: BoardSpot) => void;
  disabled?: boolean;
};

const itemClasses = `${menuItemClasses} cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-50`;
const groupLabel = "px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted";

export function MoveToMenu({ taskKey, columns, current, onMove, disabled = false }: MoveToMenuProps) {
  const column = columns.find((candidate) => columnKey(candidate.value) === current.column);
  const size = column?.cards.length ?? 0;
  return <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
    <Menu.Trigger asChild disabled={disabled}>
      <button
        type="button"
        aria-label={`Move ${taskKey} to…`}
        className="grid size-7 place-items-center rounded-md text-text-muted opacity-100 transition-colors duration-150 hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 sm:data-[state=open]:opacity-100"
      >
        <ArrowRightLeft size={13} aria-hidden="true" />
      </button>
    </Menu.Trigger>
    <Portal>
      <Menu.Positioner className="z-50">
        <Menu.Content unstyled className={`${floatPanelClasses} max-h-80 min-w-48 overflow-y-auto p-1`}>
          <Menu.ItemGroup>
            <Menu.ItemGroupLabel className={groupLabel}>Move to</Menu.ItemGroupLabel>
            {columns.map((destination) => {
              const key = columnKey(destination.value);
              return <Menu.Item key={key} value={`column:${key}`} disabled={key === current.column} onSelect={() => onMove({ column: key, index: 0 })} unstyled className={itemClasses}>
                <span className="min-w-0 flex-1 truncate">{destination.label}</span>
                <span className="text-xs tabular-nums text-text-muted">{destination.count}</span>
              </Menu.Item>;
            })}
          </Menu.ItemGroup>
          <Menu.Separator className="my-1 h-px bg-border-subtle" />
          <Menu.ItemGroup>
            <Menu.ItemGroupLabel className={groupLabel}>In {column?.label ?? "this column"}</Menu.ItemGroupLabel>
            <Menu.Item value="top" disabled={current.index === 0} onSelect={() => onMove({ column: current.column, index: 0 })} unstyled className={itemClasses}>
              <ArrowUpToLine size={14} aria-hidden="true" /> Move to top
            </Menu.Item>
            <Menu.Item value="bottom" disabled={current.index >= size - 1} onSelect={() => onMove({ column: current.column, index: size })} unstyled className={itemClasses}>
              <ArrowDownToLine size={14} aria-hidden="true" /> Move to bottom
            </Menu.Item>
          </Menu.ItemGroup>
        </Menu.Content>
      </Menu.Positioner>
    </Portal>
  </Menu.Root>;
}
