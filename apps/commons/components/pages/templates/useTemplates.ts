"use client";

import { trpc } from "@/lib/trpc/api-client";

// Templates (knowledge FRD, F6, FR-23 to FR-26). This tab's lists refresh at
// once after a change; other tabs and members follow through templates.changed
// (pageTemplate.list) and page.changed (the new page) in lib/live/rules.ts.

export function useTemplateList(workspaceId: string, enabled = true) {
  return trpc.pageTemplate.list.useQuery({ workspaceId }, { enabled: enabled && Boolean(workspaceId), retry: false, staleTime: 30_000 });
}

export function useTemplatePreview(workspaceId: string, key: string | null) {
  return trpc.pageTemplate.preview.useQuery({ workspaceId, key: key ?? "" }, { enabled: Boolean(workspaceId && key), retry: false, staleTime: 30_000 });
}

export function useTemplateActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => { void utils.pageTemplate.list.invalidate({ workspaceId }); };
  return {
    createPage: trpc.pageTemplate.createPage.useMutation({
      onSuccess: (_data, input) => {
        if (input.pageId) void utils.page.get.invalidate({ pageId: input.pageId });
      },
    }),
    save: trpc.pageTemplate.saveFromPage.useMutation({ onSuccess: refresh }),
    update: trpc.pageTemplate.update.useMutation({
      onSuccess: (_data, input) => {
        refresh();
        void utils.pageTemplate.preview.invalidate({ workspaceId, key: input.templateId });
      },
    }),
    remove: trpc.pageTemplate.delete.useMutation({ onSuccess: refresh }),
  };
}

type TrpcLikeError = { message?: string; data?: { code?: string } | null } | null | undefined;

// A sentence for a failed template call; input checks answer with a list of
// issues, not a sentence, so they get the fallback.
export function templateError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  if (code === "CONFLICT" || code === "FORBIDDEN" || code === "BAD_REQUEST" || code === "NOT_FOUND") return sentence ?? fallback;
  if (code === "SERVICE_UNAVAILABLE") return "Templates aren't available here yet.";
  return fallback;
}
