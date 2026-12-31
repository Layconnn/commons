"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { ChevronRight, FileText, FolderInput, MoreHorizontal, Plus, Table2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";

import type { PageTreeNode } from "@repo/validators/page";
import { solidPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { usePageChildren } from "@/hooks/usePage";
import { MAX_DEPTH } from "@/lib/pages/limits";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { NewPageMenu } from "./NewPageMenu";
import { pageHref } from "./pageUI";

// The page tree in the sidebar (knowledge FRD, F2, FR-2, FR-3; NFR-4): the
// ARIA tree pattern with one tab stop. Up and Down move between visible
// rows, Right expands (or enters), Left collapses (or goes to the parent),
// Home and End go to the first and last row, Enter opens the page. Rows past
// the first two levels load when expanded. Drag a row onto another to nest
// it, or onto a row's top or bottom edge to reorder; "Move to…" in a row's
// menu (and in the page's own menu) is the keyboard path.

export type DropPlace = "before" | "inside" | "after";
export type TreeMove = { pageId: string; parentId: string | null; afterId?: string | null; beforeId?: string | null };

export type PageTreeProps = {
  workspaceId: string;
  label: string;
  nodes: PageTreeNode[];
  activePageId?: string | null;
  expanded: ReadonlySet<string>;
  onToggle: (pageId: string, open: boolean) => void;
  onMove: (move: TreeMove) => void;
  onMoveTo: (node: PageTreeNode) => void;
  onTrash: (node: PageTreeNode) => void;
  onNavigate?: () => void;
};

// Where a drop lands, from the pointer's height in the row: the top and
// bottom quarters reorder, the middle nests.
export function dropPlace(offsetY: number, height: number): DropPlace {
  if (height <= 0) return "inside";
  const ratio = offsetY / height;
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return "after";
  return "inside";
}

// The move a drop asks for (FR-3); null when it changes nothing.
export function moveForDrop(dragged: string, target: Pick<PageTreeNode, "id" | "parentId" | "kind">, place: DropPlace): TreeMove | null {
  if (dragged === target.id) return null;
  if (place === "inside") return target.kind === "DATABASE" ? null : { pageId: dragged, parentId: target.id };
  return place === "before"
    ? { pageId: dragged, parentId: target.parentId, beforeId: target.id }
    : { pageId: dragged, parentId: target.parentId, afterId: target.id };
}

const DRAG_TYPE = "application/x-commons-page";

const rowClasses = (active: boolean) =>
  `group flex min-h-[32px] min-w-0 items-center gap-1 rounded-lg pr-1 text-[0.8125rem] transition-colors duration-150 ease-out ${active ? "bg-sidebar-active font-medium text-sidebar-text-strong" : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-text-strong"}`;
const rowButton = "grid size-6 shrink-0 place-items-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-text-strong focus-visible:outline-2 focus-visible:outline-sidebar-live";

type TreeContext = PageTreeProps & {
  focusedId: string | null;
  setFocusedId: (id: string) => void;
  dragOver: { id: string; place: DropPlace } | null;
  setDragOver: (value: { id: string; place: DropPlace } | null) => void;
};

function TreeItem({ node, level, setSize, position, context }: { node: PageTreeNode; level: number; setSize: number; position: number; context: TreeContext }) {
  const titleId = useId();
  const router = useRouter();
  const open = context.expanded.has(node.id);
  const lazy = open && node.hasChildren && node.children === undefined;
  const loaded = usePageChildren(node.id, lazy);
  const children = node.children ?? loaded.data;
  const title = pageTitleOrUntitled(node.title);
  const active = context.activePageId === node.id;
  const tabbable = context.focusedId ? context.focusedId === node.id : position === 1 && level === 1;
  const over = context.dragOver?.id === node.id ? context.dragOver.place : null;
  const href = pageHref(context.workspaceId, node.id);
  const Icon = node.kind === "DATABASE" ? Table2 : FileText;

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const place = dropPlace(event.clientY - rect.top, rect.height);
    if (over !== place) context.setDragOver({ id: node.id, place });
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    const dragged = event.dataTransfer.getData(DRAG_TYPE);
    context.setDragOver(null);
    if (!dragged) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const move = moveForDrop(dragged, node, dropPlace(event.clientY - rect.top, rect.height));
    if (move) context.onMove(move);
  };

  return <li role="treeitem" aria-labelledby={titleId} aria-level={level} aria-setsize={setSize} aria-posinset={position}
    aria-expanded={node.hasChildren ? open : undefined} aria-selected={active} aria-current={active ? "page" : undefined}
    tabIndex={tabbable ? 0 : -1} data-page-id={node.id} data-parent-id={node.parentId ?? ""}
    onFocus={(event) => { if (event.target === event.currentTarget) context.setFocusedId(node.id); }}
    onKeyDown={(event) => { if (event.target === event.currentTarget && event.key === "Enter") { event.preventDefault(); context.onNavigate?.(); router.push(href); } }}
    className="min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-sidebar-live">
    <div draggable onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, node.id); event.dataTransfer.effectAllowed = "move"; }}
      onDragEnd={() => context.setDragOver(null)} onDragOver={onDragOver} onDragLeave={() => { if (over) context.setDragOver(null); }} onDrop={onDrop}
      style={{ paddingLeft: `${(level - 1) * 12 + 2}px` }}
      className={`${rowClasses(active)} relative ${over === "inside" ? "ring-2 ring-sidebar-live" : ""}`}>
      {over === "before" ? <span aria-hidden="true" className="absolute inset-x-1 top-0 h-0.5 rounded-full bg-sidebar-live" /> : null}
      {over === "after" ? <span aria-hidden="true" className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-sidebar-live" /> : null}
      {node.hasChildren
        ? <button type="button" tabIndex={-1} aria-label={open ? `Collapse ${title}` : `Expand ${title}`} onClick={() => context.onToggle(node.id, !open)} className={rowButton}>
          <ChevronRight size={14} aria-hidden="true" className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`} />
        </button>
        : <span aria-hidden="true" className="size-6 shrink-0" />}
      <Link href={href} tabIndex={-1} onClick={context.onNavigate} className="flex min-h-[32px] min-w-0 flex-1 items-center gap-2 pl-0.5">
        {node.icon ? <span aria-hidden="true" className="w-4 shrink-0 text-center text-[0.875rem] leading-none">{node.icon}</span> : <Icon aria-hidden="true" className="size-4 shrink-0 opacity-80" strokeWidth={1.8} />}
        <span id={titleId} className={`min-w-0 truncate ${node.title.trim() ? "" : "italic opacity-80"}`}>{title}</span>
        {node.needsReview ? <span className="sr-only">, needs review</span> : node.verified ? <span className="sr-only">, verified</span> : null}
      </Link>
      <span className="flex shrink-0 items-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        <Menu.Root positioning={{ placement: "bottom-start", strategy: "fixed" }}>
          <Menu.Trigger asChild>
            <button type="button" tabIndex={-1} aria-label={`More actions for ${title}`} title="More actions" className={rowButton}><MoreHorizontal size={15} aria-hidden="true" /></button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner className="z-50">
              <Menu.Content unstyled className={`${solidPanelClasses} min-w-48 p-1`}>
                <Menu.Item value="move" onSelect={() => context.onMoveTo(node)} unstyled className={`${menuItemClasses} cursor-pointer`}><FolderInput size={15} aria-hidden="true" /> Move to…</Menu.Item>
                <Menu.Item value="trash" onSelect={() => context.onTrash(node)} unstyled className={`${menuItemClasses} cursor-pointer`}><Trash2 size={15} aria-hidden="true" /> Move to trash</Menu.Item>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
        {node.kind === "DOC" && level < MAX_DEPTH ? <NewPageMenu workspaceId={context.workspaceId} parentId={node.id}
          onCreated={(id) => { context.onToggle(node.id, true); context.onNavigate?.(); router.push(`${pageHref(context.workspaceId, id)}?focus=title`); }}
          trigger={<button type="button" tabIndex={-1} aria-label={`Add a page inside ${title}`} title="Add a page inside" className={rowButton}><Plus size={15} aria-hidden="true" /></button>} /> : null}
      </span>
    </div>
    {open && node.hasChildren ? <ul role="group" className="min-w-0">
      {children?.map((child, index) => <TreeItem key={child.id} node={child} level={level + 1} setSize={children.length} position={index + 1} context={context} />)}
      {!children ? <li role="none" style={{ paddingLeft: `${level * 12 + 30}px` }} className="py-1 text-xs text-sidebar-muted">Loading…</li> : null}
    </ul> : null}
  </li>;
}

// The visible rows in order, from the DOM (collapsed groups are not rendered).
function visibleItems(tree: HTMLElement | null): HTMLElement[] {
  return tree ? [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')] : [];
}

export function PageTree(props: PageTreeProps) {
  const treeRef = useRef<HTMLUListElement>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<{ id: string; place: DropPlace } | null>(null);
  const context: TreeContext = { ...props, focusedId, setFocusedId, dragOver, setDragOver };
  // One tab stop, even after the focused row went away (moved, trashed, collapsed).
  useEffect(() => {
    const items = visibleItems(treeRef.current);
    if (items.length && !items.some((item) => item.tabIndex === 0)) items[0]!.tabIndex = 0;
  });

  const focusItem = (item: HTMLElement | undefined) => {
    if (!item) return;
    setFocusedId(item.dataset.pageId ?? null);
    item.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const current = event.target as HTMLElement;
    if (current.getAttribute("role") !== "treeitem") return;
    const items = visibleItems(treeRef.current);
    const index = items.indexOf(current);
    const id = current.dataset.pageId!;
    const expandable = current.hasAttribute("aria-expanded");
    const open = current.getAttribute("aria-expanded") === "true";
    switch (event.key) {
      case "ArrowDown": event.preventDefault(); focusItem(items[index + 1]); break;
      case "ArrowUp": event.preventDefault(); focusItem(items[index - 1]); break;
      case "Home": event.preventDefault(); focusItem(items[0]); break;
      case "End": event.preventDefault(); focusItem(items.at(-1)); break;
      case "ArrowRight":
        event.preventDefault();
        if (expandable && !open) props.onToggle(id, true);
        else if (open) focusItem(current.querySelector<HTMLElement>('[role="group"] > [role="treeitem"]') ?? undefined);
        break;
      case "ArrowLeft": {
        event.preventDefault();
        if (open) { props.onToggle(id, false); break; }
        const parentId = current.dataset.parentId;
        if (parentId) focusItem(items.find((item) => item.dataset.pageId === parentId));
        break;
      }
      default: break;
    }
  };

  return <ul ref={treeRef} role="tree" aria-label={props.label} onKeyDown={onKeyDown} className="flex min-w-0 flex-col gap-px"
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(null); }}>
    {props.nodes.map((node, index) => <TreeItem key={node.id} node={node} level={1} setSize={props.nodes.length} position={index + 1} context={context} />)}
  </ul>;
}
