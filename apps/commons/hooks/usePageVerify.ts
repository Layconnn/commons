"use client";

import { trpc } from "@/lib/trpc/api-client";

// Verify, verify again and remove verification (knowledge FRD, FR-59, FR-62).
// This tab refreshes the page, the tree, the browser and "Needs you" at once;
// other tabs and members follow from page.changed (lib/live/rules.ts).
export function usePageVerifyActions(pageId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.page.get.invalidate({ pageId }),
    utils.page.tree.invalidate(),
    utils.page.list.invalidate(),
    utils.home.needsYou.invalidate(),
  ]);
  return {
    verify: trpc.pageVerify.verify.useMutation({ onSuccess: refresh }),
    remove: trpc.pageVerify.remove.useMutation({ onSuccess: refresh }),
  };
}
