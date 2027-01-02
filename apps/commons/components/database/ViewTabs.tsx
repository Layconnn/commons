"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { ArrowLeft, ArrowRight, KanbanSquare, MoreHorizontal, Pencil, Plus, Table2, Trash2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { DATABASE_LIMITS, type DatabaseViewDef } from "@repo/validators/database";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import type { DatabaseActions } from "@/hooks/useDatabase";

import { databaseError, fieldClasses, iconButtonClasses, nextViewName } from "./databaseUI";

// A database's shared views as tabs (knowledge FRD, F11 step 5; FR-50):
// every reader switches between them; editors add (table or board), rename,
// reorder and delete up to 20. Arrow keys move between tabs (ARIA tabs).

type ViewTabsProps = {
  databaseId: string;
  views: DatabaseViewDef[];
  selectedId: string;
  canEdit: boolean;
  actions: DatabaseActions;
  // The id of the panel the tabs control.
  panelId: string;
  onSelect: (viewId: string) => void;
};

const itemClasses = `${menuItemClasses} cursor-pointer`;
const ViewIcon = ({ type }: { type: DatabaseViewDef["type"] }) => (type === "BOARD" ? <KanbanSquare size={14} aria-hidden="true" /> : <Table2 size={14} aria-hidden="true" />);

export function ViewTabs({ databaseId, views, selectedId, canEdit, actions, panelId, onSelect }: ViewTabsProps) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const index = Math.max(0, views.findIndex((view) => view.id === selectedId));
  const selected = views[index];
  const actionError = databaseError(actions.createView.error ?? actions.reorderViews.error, "Could not change the views. Please try again.");

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: views.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const next = (keys[event.key]! + views.length) % views.length;
    onSelect(views[next]!.id);
    tabs.current[next]?.focus();
  };

  const move = (by: -1 | 1) => {
    const ids = views.map((view) => view.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    actions.reorderViews.mutate({ databaseId, viewIds: ids });
  };

  const add = (type: "TABLE" | "BOARD") => actions.createView.mutate(
    { databaseId, name: nextViewName(views, type), type },
    { onSuccess: (view) => onSelect(view.id) },
  );

  return <div className="flex min-w-0 items-center gap-1 border-b border-border-subtle">
    <div role="tablist" aria-label="Views" onKeyDown={onKeyDown} className="flex min-w-0 items-end gap-0.5 overflow-x-auto">
      {views.map((view, at) => <button
        key={view.id}
        ref={(element) => { tabs.current[at] = element; }}
        type="button"
        role="tab"
        id={`view-tab-${view.id}`}
        aria-selected={view.id === selectedId}
        aria-controls={panelId}
        tabIndex={view.id === selectedId ? 0 : -1}
        onClick={() => onSelect(view.id)}
        className="-mb-px inline-flex min-h-9 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-2.5 text-sm text-text-secondary transition-colors duration-150 ease-out hover:text-text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring aria-selected:border-brand-action aria-selected:font-medium aria-selected:text-text-primary"
      >
        <ViewIcon type={view.type} />
        <span className="max-w-40 truncate">{view.name}</span>
      </button>)}
    </div>
    {canEdit && selected ? <Menu.Root positioning={{ placement: "bottom-start", strategy: "fixed" }}>
      <Menu.Trigger asChild>
        <button type="button" aria-label={`Options for the view ${selected.name}`} className={iconButtonClasses}><MoreHorizontal size={15} aria-hidden="true" /></button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-44 p-1`}>
            <Menu.Item value="rename" onSelect={() => setDialog("rename")} unstyled className={itemClasses}><Pencil size={14} aria-hidden="true" /> Rename view</Menu.Item>
            <Menu.Item value="left" disabled={index === 0} onSelect={() => move(-1)} unstyled className={`${itemClasses} data-[disabled]:opacity-50`}><ArrowLeft size={14} aria-hidden="true" /> Move left</Menu.Item>
            <Menu.Item value="right" disabled={index === views.length - 1} onSelect={() => move(1)} unstyled className={`${itemClasses} data-[disabled]:opacity-50`}><ArrowRight size={14} aria-hidden="true" /> Move right</Menu.Item>
            <Menu.Item value="delete" disabled={views.length <= 1} onSelect={() => setDialog("delete")} unstyled className={`${itemClasses} !text-danger data-[disabled]:opacity-50`}><Trash2 size={14} aria-hidden="true" /> Delete view</Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root> : null}
    {canEdit ? <Menu.Root positioning={{ placement: "bottom-start", strategy: "fixed" }}>
      <Menu.Trigger asChild>
        <button type="button" disabled={views.length >= DATABASE_LIMITS.views || actions.createView.isPending} className="inline-flex min-h-9 pointer-coarse:min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50">
          <Plus size={14} aria-hidden="true" /> Add view
        </button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-40 p-1`}>
            <Menu.Item value="table" onSelect={() => add("TABLE")} unstyled className={itemClasses}><Table2 size={14} aria-hidden="true" /> Table</Menu.Item>
            <Menu.Item value="board" onSelect={() => add("BOARD")} unstyled className={itemClasses}><KanbanSquare size={14} aria-hidden="true" /> Board</Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root> : null}
    {actionError ? <p role="alert" className="sr-only">{actionError}</p> : null}
    {dialog === "rename" && selected ? <RenameViewDialog view={selected} actions={actions} onClose={() => setDialog(null)} /> : null}
    {dialog === "delete" && selected ? <DeleteViewDialog view={selected} actions={actions} onClose={() => setDialog(null)} onDeleted={() => onSelect(views.find((view) => view.id !== selected.id)!.id)} /> : null}
  </div>;
}

function RenameViewDialog({ view, actions, onClose }: { view: DatabaseViewDef; actions: DatabaseActions; onClose: () => void }) {
  const [name, setName] = useState(view.name);
  const update = actions.updateView;
  const error = databaseError(update.error, "Could not rename the view. Please try again.");
  return <Modal title="Rename view" onClose={onClose} busy={update.isPending}>
    <form className="flex flex-col gap-4" onSubmit={(event) => {
      event.preventDefault();
      if (!name.trim()) return;
      update.mutate({ viewId: view.id, name: name.trim() }, { onSuccess: onClose });
    }}>
      <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">Name
        <input value={name} maxLength={DATABASE_LIMITS.viewName} required onChange={(event) => setName(event.target.value)} className={fieldClasses} />
      </label>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose} disabled={update.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={update.isPending || !name.trim()}>{update.isPending ? "Saving..." : "Save"}</Button>
      </div>
    </form>
  </Modal>;
}

function DeleteViewDialog({ view, actions, onClose, onDeleted }: { view: DatabaseViewDef; actions: DatabaseActions; onClose: () => void; onDeleted: () => void }) {
  const remove = actions.deleteView;
  const error = databaseError(remove.error, "Could not delete the view. Please try again.");
  return <Modal title={`Delete the view ${view.name}?`} onClose={onClose} busy={remove.isPending} description="Its filters, sorts and layout go for everyone. Rows stay in the database.">
    {error ? <p role="alert" className="mb-3 text-sm text-danger">{error}</p> : null}
    <div className="flex justify-end gap-2">
      <Button onClick={onClose} disabled={remove.isPending}>Cancel</Button>
      <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate({ viewId: view.id }, { onSuccess: () => { onDeleted(); onClose(); } })}>
        {remove.isPending ? "Deleting..." : "Delete view"}
      </Button>
    </div>
  </Modal>;
}
