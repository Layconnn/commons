"use client";

import type { PageListFilter, PageListItem, PageListSort, PageViewer } from "@repo/validators/page";
import { isManagerRole, pagePermissions, type WorkspaceRoleValue } from "@/lib/pages/permissions";
import { trpc } from "@/lib/trpc/api-client";

// Pages (knowledge TDD, Client; FRD FR-1 to FR-11). Live: page.changed
// refetches the tree, children, lists and meta, and page.content the meta
// (lib/live/rules.ts); the mutations below also refresh this tab at once.

// A page's meta, breadcrumbs, the viewer's permissions and counts.
export function usePage(pageId: string) {
  return trpc.page.get.useQuery({ pageId }, { retry: false, staleTime: 15_000 });
}

// The sidebar tree: two levels plus the pages expanded on this device.
export function usePageTree(workspaceId: string | undefined, expandedIds: string[]) {
  return trpc.page.tree.useQuery(
    { workspaceId: workspaceId ?? "", expandedIds },
    { enabled: Boolean(workspaceId), retry: false, staleTime: 30_000, placeholderData: (previous) => previous },
  );
}

// Children of a page deeper than the tree loads at first.
export function usePageChildren(pageId: string, enabled: boolean) {
  return trpc.page.children.useQuery({ pageId }, { enabled, retry: false, staleTime: 30_000 });
}

// The pages browser, 50 at a time.
export function usePageList(workspaceId: string, filter: PageListFilter, sort: PageListSort, query: string) {
  return trpc.page.list.useInfiniteQuery(
    { workspaceId, filter, sort, query: query || undefined, take: 50 },
    { getNextPageParam: (page) => page.nextCursor ?? undefined, retry: false, placeholderData: (previous) => previous },
  );
}

// What the viewer may do with each page of a list. The list says enough about
// most pages; a Locked page or a template of someone else's may still be
// theirs to edit, and its own read answers that.
export function usePageRights(items: PageListItem[], userId: string | undefined, role: WorkspaceRoleValue | null): Map<string, PageViewer> {
  const known = new Map<string, PageViewer>();
  const unsure: PageListItem[] = [];
  for (const item of userId && role ? items : []) {
    const ownerId = item.owner?.id ?? null;
    known.set(item.id, pagePermissions({
      access: item.access, ownerId, role, isTemplate: item.isTemplate, archived: Boolean(item.archivedAt), isEditor: false,
      // Only its creator is ever shown a private page.
      createdById: item.access === "PRIVATE" ? userId! : null,
    }, userId!));
    if (!isManagerRole(role) && (item.isTemplate || (item.access === "LOCKED" && ownerId !== userId))) unsure.push(item);
  }
  const asked = trpc.useQueries((t) => unsure.map((item) => t.page.get({ pageId: item.id }, { retry: false, staleTime: 15_000 })));
  unsure.forEach((item, index) => {
    const viewer = asked[index]?.data?.viewer;
    if (viewer) known.set(item.id, viewer);
  });
  return known;
}

// Every change to pages, with this tab refreshed as soon as it succeeds.
export function usePageActions() {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.page.tree.invalidate(),
    utils.page.children.invalidate(),
    utils.page.list.invalidate(),
    utils.page.get.invalidate(),
  ]);
  const options = { onSuccess: () => { void refresh(); } };
  const andSaved = { onSuccess: () => { void refresh(); void utils.saved.list.invalidate(); } };
  return {
    create: trpc.page.create.useMutation(options),
    update: trpc.page.update.useMutation(options),
    move: trpc.page.move.useMutation(options),
    setAccess: trpc.page.setAccess.useMutation(andSaved),
    setEditors: trpc.page.setEditors.useMutation(options),
    setOwner: trpc.page.setOwner.useMutation(options),
    trash: trpc.page.trash.useMutation(andSaved),
    restore: trpc.page.restore.useMutation(andSaved),
    purge: trpc.page.purge.useMutation(andSaved),
  };
}

export function useMarkPageSeen() {
  return trpc.page.markSeen.useMutation();
}
