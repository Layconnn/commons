"use client";

import { TriangleAlert } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { Modal } from "@/components/common/Modal";
import { CreateDecisionForm } from "@/components/decision/CreateDecisionForm";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { ERROR_COPY } from "@/lib/realtime/labels";
import { readMessagePromotion } from "./MessagePromotion";

// The proposal form over the conversation while the address names a message.
// A private conversation warns that the decision and quote are visible to
// the whole workspace (F6, step 2).
export function PromoteMessageDialog({ workspaceId, conversation }: { workspaceId: string; conversation: { id: string; kind: string; label: string } }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const workspace = useWorkspaceDetail(workspaceId);
  const source = readMessagePromotion(params);
  const close = useCallback(() => {
    const next = new URLSearchParams(params?.toString() ?? "");
    next.delete("fromMessage");
    next.delete("quote");
    // H6 slots (close): intelligence rows replace their own placeholder with one line.
    // H6 row 5: next.delete("draft"); (the AI draft prefill and DraftBanner live in CreateDecisionForm; so does row 6's check)
    // /H6 slots
    const query = next.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
  }, [params, router, pathname]);
  if (!source) return null;
  const isPrivate = conversation.kind !== "PUBLIC_CHANNEL";
  return <Modal title="Propose a decision" description="The decision links back to the message for people who can see this conversation." onClose={close} size="wide" initialFocus="[name=question]">
    {isPrivate ? <p role="note" className="mb-4 flex items-start gap-2 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3.5 py-2.5 text-sm leading-6 text-text-primary">
      <TriangleAlert size={16} aria-hidden="true" className="mt-1 shrink-0 text-attention-text" />
      {ERROR_COPY.privatePromote(workspace.data?.name ?? "this workspace")}
    </p> : null}
    <CreateDecisionForm workspaceId={workspaceId} discussionTitle={conversation.label} onCancel={close} />
  </Modal>;
}

