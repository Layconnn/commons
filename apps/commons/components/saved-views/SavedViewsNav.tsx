"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { ArrowDown, ArrowUp, Ellipsis, ListFilter, Pencil, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useId, useRef, useState, type FormEvent } from "react";

import { Modal } from "@/components/common/Modal";
import { railIcon, railLabel, railNote, railRow, railRowButton, railWaiting } from "@/components/shell/rail";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { useSavedViewActions, useSavedViews } from "@/hooks/useSavedViews";
import { pagePath, parseFilters, serializeFilters } from "@/lib/decision-filters";
import type { SavedViewPage } from "@repo/validators/saved-view";

import { PAGE_LABELS, droppedPhrase, fieldClasses, nameProblem, savedViewError } from "./savedViewsUI";

type View = { id: string; name: string; page: SavedViewPage; query: string; href: string; dropped: string[] };

// The sidebar's "Views" section (signature depth FRD, F13, FR-37, FR-38): the
// member's saved views for this workspace, in their order. Each opens its page
// and filters; its menu renames, moves up or down, or deletes it. Personal, so
// it shows only the viewer's views; it updates in their other tabs through the
// views.changed notice. Hidden while the sidebar is collapsed to icons.
function RenameDialog({ workspaceId, view, onClose }: { workspaceId: string; view: View; onClose: () => void }) {
  const { rename } = useSavedViewActions(workspaceId);
  const [name, setName] = useState(view.name);
  const [problem, setProblem] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (rename.isPending) return;
    const found = nameProblem(name);
    if (found) { setProblem(found); inputRef.current?.focus(); return; }
    rename.mutate({ viewId: view.id, name: name.trim() }, { onSuccess: onClose });
  };
  const error = savedViewError(rename.error, "Could not rename the view. Please try again.");
  return <Modal title="Rename view" onClose={onClose} busy={rename.isPending}>
    <form onSubmit={submit} aria-label="Rename view" className="space-y-2">
      <label htmlFor={`${id}-name`} className="block text-sm font-medium text-text-primary">Name</label>
      <input id={`${id}-name`} ref={inputRef} value={name} maxLength={60} autoComplete="off"
        onChange={(event) => { setName(event.target.value); setProblem(null); }}
        aria-invalid={Boolean(problem)} aria-describedby={problem ? `${id}-error` : undefined} className={fieldClasses} />
      {problem ? <p id={`${id}-error`} role="alert" className="text-xs text-danger">{problem}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={rename.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={rename.isPending}>{rename.isPending ? "Saving..." : "Save name"}</Button>
      </div>
    </form>
  </Modal>;
}

function DeleteDialog({ workspaceId, view, onClose }: { workspaceId: string; view: View; onClose: () => void }) {
  const { remove } = useSavedViewActions(workspaceId);
  const error = savedViewError(remove.error, "Could not delete the view. Please try again.");
  return <Modal title="Delete this view?" description={<>&ldquo;{view.name}&rdquo; leaves your sidebar. Nothing else changes.</>} onClose={onClose} busy={remove.isPending}>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button variant="ghost" onClick={onClose} disabled={remove.isPending}>Keep it</Button>
      <Button variant="danger" onClick={() => remove.mutate({ viewId: view.id }, { onSuccess: onClose })} disabled={remove.isPending}>{remove.isPending ? "Deleting..." : "Delete view"}</Button>
    </div>
  </Modal>;
}

function SavedViewsNavInner({ workspaceId, collapsed = false, onNavigate }: { workspaceId?: string; collapsed?: boolean; onNavigate?: () => void }) {
  const views = useSavedViews(workspaceId && !collapsed ? workspaceId : undefined);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { move } = useSavedViewActions(workspaceId ?? "");
  const [renaming, setRenaming] = useState<View | null>(null);
  const [deleting, setDeleting] = useState<View | null>(null);
  const moveError = savedViewError(move.error, "Could not move the view. Please try again.");
  if (!workspaceId || collapsed) return null;
  // Access problems show on the page itself; the section stays out of the way.
  if (views.error && !views.data) return null;

  const items = views.data?.views ?? [];
  const search = searchParams?.toString() ?? "";
  const isActive = (view: View) => pathname === pagePath(workspaceId, view.page)
    && serializeFilters(parseFilters(search, view.page).filters, view.page) === view.query;

  return <div>
    <p id="saved-views-heading" className={railLabel}>Views</p>
    {views.isLoading ? <div role="status" aria-label="Loading views">
      {[1, 2].map((row) => <span key={row} aria-hidden="true" className={railWaiting} />)}
    </div> : null}
    {views.data && !items.length ? <p className={railNote}>Save the filters you use often. They&rsquo;ll show here.</p> : null}
    {items.length ? <nav aria-labelledby="saved-views-heading">
      <ul className="flex flex-col">
        {items.map((view, index) => {
          const active = isActive(view);
          return <li key={view.id} className="group relative flex min-w-0 items-center">
            <Link href={view.href} aria-current={active ? "page" : undefined} onClick={onNavigate} className={`${railRow({ active })} !pr-12`}
              title={view.dropped.length ? `Opens without ${droppedPhrase(view.dropped)}` : undefined}>
              <ListFilter aria-hidden="true" className={railIcon} strokeWidth={1.8} /><span className="min-w-0 truncate">{view.name}</span>
              <span className="sr-only">, {PAGE_LABELS[view.page]}{view.dropped.length ? `, opens without ${droppedPhrase(view.dropped)}` : ""}</span>
              {view.dropped.length ? <TriangleAlert aria-hidden="true" className="ml-auto size-3.5 shrink-0" strokeWidth={1.8} /> : null}
            </Link>
            <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
              <Menu.Trigger asChild>
                <button type="button" aria-label={`Options for view ${view.name}`} title="View options"
                  className={`${railRowButton(active)} absolute right-2 top-1/2 -translate-y-1/2`}>
                  <Ellipsis size={16} aria-hidden="true" />
                </button>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner className="z-50">
                  <Menu.Content unstyled className={`${floatPanelClasses} min-w-44 p-1`}>
                    <Menu.Item value="rename" onSelect={() => { setRenaming(view); }} unstyled className={`${menuItemClasses} cursor-pointer`}>
                      <Pencil size={15} aria-hidden="true" /> Rename
                    </Menu.Item>
                    <Menu.Item value="up" disabled={index === 0 || move.isPending} onSelect={() => move.mutate({ viewId: view.id, direction: "up" })} unstyled className={`${menuItemClasses} cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-50`}>
                      <ArrowUp size={15} aria-hidden="true" /> Move up
                    </Menu.Item>
                    <Menu.Item value="down" disabled={index === items.length - 1 || move.isPending} onSelect={() => move.mutate({ viewId: view.id, direction: "down" })} unstyled className={`${menuItemClasses} cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-50`}>
                      <ArrowDown size={15} aria-hidden="true" /> Move down
                    </Menu.Item>
                    <Menu.Item value="delete" onSelect={() => { setDeleting(view); }} unstyled className={`${menuItemClasses} cursor-pointer !text-danger`}>
                      <Trash2 size={15} aria-hidden="true" /> Delete
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Positioner>
              </Portal>
            </Menu.Root>
          </li>;
        })}
      </ul>
    </nav> : null}
    {moveError ? <p role="alert" className={railNote}>{moveError}</p> : null}
    {renaming ? <RenameDialog workspaceId={workspaceId} view={renaming} onClose={() => setRenaming(null)} /> : null}
    {deleting ? <DeleteDialog workspaceId={workspaceId} view={deleting} onClose={() => setDeleting(null)} /> : null}
  </div>;
}

// useSearchParams needs a Suspense boundary on statically rendered pages.
export function SavedViewsNav(props: Parameters<typeof SavedViewsNavInner>[0]) {
  return <Suspense fallback={null}><SavedViewsNavInner {...props} /></Suspense>;
}
