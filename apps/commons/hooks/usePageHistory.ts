"use client";

import { trpc } from "@/lib/trpc/api-client";

// A page's history (knowledge FRD, F10; FR-39 to FR-43). Live: page.versions
// refetches the list in every open tab (lib/live/rules.ts), page.content the
// comparison with the current page; a restore reaches open editors on the
// page channel.

export const VERSIONS_PER_PAGE = 30;

export function usePageVersions(pageId: string, enabled: boolean) {
  return trpc.pageHistory.list.useInfiniteQuery(
    { pageId, take: VERSIONS_PER_PAGE },
    { getNextPageParam: (page) => page.nextCursor ?? undefined, enabled: enabled && Boolean(pageId), retry: false },
  );
}

export function usePageVersion(pageId: string, versionId: string | null) {
  // A kept version never changes, so it is fetched once.
  return trpc.pageHistory.get.useQuery({ pageId, versionId: versionId ?? "" }, { enabled: Boolean(pageId && versionId), retry: false, staleTime: Infinity });
}

export function usePageVersionDiff(pageId: string, versionId: string | null, enabled: boolean) {
  return trpc.pageHistory.diff.useQuery({ pageId, versionId: versionId ?? "" }, { enabled: enabled && Boolean(pageId && versionId), retry: false });
}

export function usePageHistoryActions(pageId: string) {
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.pageHistory.list.invalidate({ pageId });
    void utils.pageHistory.diff.invalidate({ pageId });
  };
  return {
    name: trpc.pageHistory.name.useMutation({ onSuccess: refresh }),
    restore: trpc.pageHistory.restore.useMutation({
      onSuccess: () => {
        refresh();
        void utils.page.get.invalidate({ pageId });
      },
    }),
  };
}
