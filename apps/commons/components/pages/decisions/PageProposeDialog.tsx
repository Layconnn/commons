"use client";

import { TriangleAlert } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import type { PageMeta } from "@repo/validators/page";
import { Modal } from "@/components/common/Modal";
import { CreateDecisionForm } from "@/components/decision/CreateDecisionForm";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { pageTitleOrUntitled, privateProposeWarning } from "@/lib/pages/labels";
import { readPagePromotion } from "./decisionCopy";

// The proposal form over the page while the address names this page as the
// source (?fromPage=&block=&quote=; knowledge FRD, F7 steps 2 and 3, FR-30).
// A private page warns that the decision and the quote will be visible to the
// whole workspace. On Propose the member stays on the page: the server adds
// the embed after the source block, and it arrives in the editor on the page
// channel.
export function PageProposeDialog({ page, onProposed }: { page: PageMeta; onProposed: (decisionId: string) => void }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const workspace = useWorkspaceDetail(page.workspaceId);
  const source = readPagePromotion(params);
  const close = useCallback(() => {
    const next = new URLSearchParams(params?.toString() ?? "");
    for (const key of ["fromPage", "block", "quote"]) next.delete(key);
    // H6 slots (close): intelligence rows replace their own placeholder with one line.
    // H6 row 5: next.delete("draft"); (the AI draft prefill and DraftBanner live in CreateDecisionForm; so does row 6's check)
    // /H6 slots
    const query = next.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}${source ? `#b-${source.blockId}` : ""}`, { scroll: false });
  }, [params, router, pathname, source]);
  const proposed = useCallback((decisionId: string) => {
    onProposed(decisionId);
    close();
  }, [onProposed, close]);

  if (!source || source.pageId !== page.id || page.isTemplate) return null;
  return <Modal title="Propose a decision" description="The decision links back to this page for people who can read it." onClose={close} size="wide" initialFocus="[name=question]">
    {page.access === "PRIVATE" ? <p role="note" className="mb-4 flex items-start gap-2 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3.5 py-2.5 text-sm leading-6 text-text-primary">
      <TriangleAlert size={16} aria-hidden="true" className="mt-1 shrink-0 text-attention-text" />
      {privateProposeWarning(workspace.data?.name ?? "this workspace")}
    </p> : null}
    <CreateDecisionForm workspaceId={page.workspaceId} discussionTitle={pageTitleOrUntitled(page.title)} onCancel={close} onCreated={proposed} />
  </Modal>;
}
