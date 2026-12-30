"use client";

import { trpc } from "@/lib/trpc/api-client";

// A member's saved views in one workspace (signature depth FRD, FR-37, FR-38).
// The member's other tabs refresh through the views.changed notice.
export function useSavedViews(workspaceId: string | undefined) {
  return trpc.savedView.list.useQuery({ workspaceId: workspaceId ?? "" }, { enabled: Boolean(workspaceId) });
}

// Every mutation returns the fresh list, which replaces the cached one.
export function useSavedViewActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const onSuccess = (data: { views: Awaited<ReturnType<typeof utils.savedView.list.fetch>>["views"]; limit: number }) => {
    utils.savedView.list.setData({ workspaceId }, { views: data.views, limit: data.limit });
  };
  const onError = () => void utils.savedView.list.invalidate({ workspaceId });
  return {
    create: trpc.savedView.create.useMutation({ onSuccess, onError }),
    rename: trpc.savedView.rename.useMutation({ onSuccess, onError }),
    move: trpc.savedView.move.useMutation({ onSuccess, onError }),
    remove: trpc.savedView.delete.useMutation({ onSuccess, onError }),
  };
}
