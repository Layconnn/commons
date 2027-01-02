"use client";

import type { DatabaseFilter, DatabaseSort } from "@repo/validators/database";
import { trpc } from "@/lib/trpc/api-client";

// Databases (knowledge TDD, Client "Databases"; FRD FR-44 to FR-51). Live:
// database.changed (g = the database id) refetches the schema, rows and an
// open row in every other tab (lib/live/rules.ts); the mutations below also
// refresh this tab as soon as they succeed.

// The schema, views, row count and whether the viewer may change them.
export function useDatabase(databaseId: string | null | undefined) {
  return trpc.database.get.useQuery({ databaseId: databaseId ?? "" }, { enabled: Boolean(databaseId), retry: false, staleTime: 15_000 });
}

// A view's rows (or ad hoc filters and sorts for readers), 100 at a time.
export function useDatabaseRows(databaseId: string, viewId: string | undefined, adHoc?: { filters: DatabaseFilter[]; sorts: DatabaseSort[] }) {
  return trpc.database.rows.useInfiniteQuery(
    { databaseId, viewId, ...(adHoc ? { filters: adHoc.filters, sorts: adHoc.sorts } : {}), take: 100 },
    { enabled: Boolean(viewId), getNextPageParam: (page) => page.nextCursor ?? undefined, retry: false, staleTime: 10_000, placeholderData: (previous) => previous },
  );
}

// One row with its cells, for a row opened as a page.
export function useDatabaseRow(databaseId: string | null, rowId: string) {
  return trpc.database.row.useQuery({ databaseId: databaseId ?? "", rowId }, { enabled: Boolean(databaseId), retry: false, staleTime: 10_000 });
}

export function useDatabaseActions(databaseId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.database.get.invalidate({ databaseId }),
    utils.database.rows.invalidate({ databaseId }),
    utils.database.row.invalidate({ databaseId }),
  ]);
  const options = { onSuccess: () => { void refresh(); } };
  return {
    updateSchema: trpc.database.updateSchema.useMutation(options),
    addRow: trpc.database.addRow.useMutation(options),
    setCell: trpc.database.setCell.useMutation({ onSuccess: () => { void refresh(); void utils.page.get.invalidate(); } }),
    moveRow: trpc.database.moveRow.useMutation(options),
    createView: trpc.database.createView.useMutation(options),
    updateView: trpc.database.updateView.useMutation(options),
    deleteView: trpc.database.deleteView.useMutation(options),
    reorderViews: trpc.database.reorderViews.useMutation(options),
    trashRow: trpc.page.trash.useMutation(options),
  };
}

export type DatabaseActions = ReturnType<typeof useDatabaseActions>;

// "New page → Database" (FR-44).
export function useCreateDatabase() {
  const utils = trpc.useUtils();
  return trpc.database.create.useMutation({
    onSuccess: () => {
      void utils.page.tree.invalidate();
      void utils.page.children.invalidate();
      void utils.page.list.invalidate();
    },
  });
}

// Members and recent decisions for person and decision cells, filters and
// board columns (FR-45, FR-51), loaded once while a database is open. Every
// member may search members (the full list is for managers), so this is the
// viewer plus the first members the search returns; the person editor
// searches as you type.
export function useDatabasePickers(workspaceId: string, enabled = true) {
  const me = trpc.auth.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const others = trpc.workspace.searchMentionMembers.useQuery({ workspaceId, query: "" }, { enabled: enabled && Boolean(workspaceId), retry: false, staleTime: 60_000 });
  const decisions = trpc.decision.listByWorkspace.useQuery({ workspaceId, take: 100 }, { enabled: enabled && Boolean(workspaceId), retry: false, staleTime: 30_000 });
  const self = me.data ? [{ id: me.data.id, label: me.data.name?.trim() || me.data.username, username: me.data.username }] : [];
  return {
    workspaceId,
    meId: me.data?.id ?? null,
    members: [...self, ...(others.data ?? []).map((member) => ({ id: member.id, label: member.name?.trim() || member.username, username: member.username }))],
    decisions: (decisions.data?.items ?? []).map((decision) => ({ id: decision.id, question: decision.question, status: decision.status })),
  };
}

export type DatabasePickers = ReturnType<typeof useDatabasePickers>;
