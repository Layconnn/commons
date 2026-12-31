"use client";

import { ListPlus, Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";

import { FollowUpsDialog } from "./FollowUpsDialog";
import { deliveryError, useDeliveryActions, useDeliveryView } from "./useDelivery";

// "Turn the follow-ups into tasks?" (work FRD, F5.3, FR-20): for the finalizer
// and the owner of a decision with follow-up lines and no tasks, until they
// create tasks or choose "Not now" (remembered per person and decision). The
// server decides (delivery.forDecision viewer.showFollowUpBanner); a task
// added from anywhere takes the banner away live (task.changed).
export type FollowUpBannerProps = { workspaceId: string; decisionId: string };

export function FollowUpBanner({ workspaceId, decisionId }: FollowUpBannerProps) {
  const view = useDeliveryView(workspaceId, decisionId);
  const { dismissSuggestion: dismiss } = useDeliveryActions();
  const [open, setOpen] = useState(false);
  const error = deliveryError(dismiss.error, "That didn't work. Please try again.");
  // The dialog stays put if the banner goes while it is open (a task added elsewhere).
  const dialog = open ? <FollowUpsDialog workspaceId={workspaceId} decisionId={decisionId} onClose={() => setOpen(false)} /> : null;
  return <>{view.data?.viewer.showFollowUpBanner ? <section aria-labelledby="follow-up-banner-heading" className="canopy-rise mt-7 flex min-w-0 flex-col gap-3 rounded-2xl border border-callout-line bg-callout px-5 py-4 sm:flex-row sm:items-center">
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-brand-link"><Sparkles size={17} /></span>
    <div className="min-w-0 flex-1">
      <h2 id="follow-up-banner-heading" className="m-0 text-[0.9375rem] font-medium text-text-primary">Turn the follow-ups into tasks?</h2>
      <p className="m-0 mt-0.5 text-[0.8125rem] leading-6 text-text-secondary">Each follow-up line can become a task that serves this decision, so its delivery shows here.</p>
      {error ? <p role="alert" className="m-0 mt-1 text-xs text-danger">{error}</p> : null}
    </div>
    <div className="flex shrink-0 flex-wrap gap-2">
      <Button variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate({ workspaceId, decisionId })}>{dismiss.isPending ? "Hiding…" : "Not now"}</Button>
      <Button variant="primary" icon={<ListPlus size={15} aria-hidden="true" />} onClick={() => setOpen(true)}>Create tasks</Button>
    </div>
  </section> : null}{dialog}</>;
}
