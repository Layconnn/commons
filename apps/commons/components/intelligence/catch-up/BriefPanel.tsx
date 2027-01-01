"use client";

import { RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { CatchUpBrief, CatchUpChanges, CatchUpWindow } from "@repo/validators/intelligence";

import { AiAvailability } from "@/components/intelligence/AiAvailability";
import { AiFeedback } from "@/components/intelligence/AiFeedback";
import { AiLabel } from "@/components/intelligence/AiLabel";
import { CitedText } from "@/components/intelligence/CitedText";
import { SourceList } from "@/components/intelligence/SourceList";
import { useAiState } from "@/components/intelligence/useAiState";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { AI_COPY, aiStateMessage, newSinceLabel, summaryLabel } from "@/lib/ai/labels";
import { BRIEF_MIN_CHANGES } from "@/lib/ai/limits";
import { trpc } from "@/lib/trpc/api-client";

import { eligibleCount } from "./labels";

// The brief (H6 FRD, F3.4, F3.6, FR-21, FR-22, FR-24). Reads the brief made
// for this window (catchUp.cachedBrief, refetched live: it only recounts
// "n new things since this brief", never calls the model). When none is
// cached, AI is ready and there are enough changes, it asks for one once,
// when the panel first comes into view. Update brief regenerates.

export function useCachedBrief(workspaceId: string, window: CatchUpWindow, enabled = true) {
  return trpc.catchUp.cachedBrief.useQuery({ workspaceId, window }, { enabled, staleTime: 30_000 });
}

function BriefBody({ brief, newSince, updating, onUpdate }: { brief: CatchUpBrief; newSince: number; updating: boolean; onUpdate: () => void }) {
  return <div className="min-w-0">
    {newSince > 0 ? <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
      <p className="m-0 text-[0.8125rem] font-medium text-text-primary">{newSinceLabel(newSince)}</p>
      <Button size="sm" variant="secondary" disabled={updating} onClick={onUpdate} icon={<RefreshCw size={14} aria-hidden="true" />}>{updating ? "Updating…" : "Update brief"}</Button>
    </div> : null}
    <div className="border-l-2 border-brand-accent pl-4">
      {brief.headline.text ? <CitedText value={brief.headline} sources={brief.sources} /> : null}
      {brief.sections.map((section) => <section key={section.title} aria-label={section.title} className="mt-4">
        <h3 className="mb-1.5 text-[0.8125rem] font-semibold text-text-primary">{section.title}</h3>
        <ul className="m-0 list-disc space-y-1.5 pl-5 text-[0.9375rem] leading-relaxed text-text-primary">
          {section.bullets.map((bullet, index) => <CitedText key={index} as="li" value={bullet} sources={brief.sources} />)}
        </ul>
      </section>)}
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <AiLabel text={summaryLabel(brief.changeCount)} />
      <AiFeedback usageId={brief.usageId} feature="CATCH_UP" />
    </div>
  </div>;
}

export function BriefPanel({ workspaceId, window, changes }: { workspaceId: string; window: CatchUpWindow; changes: CatchUpChanges | undefined }) {
  const ai = useAiState(workspaceId);
  const state = ai.data?.state;
  const ready = state === "ready";
  const cached = useCachedBrief(workspaceId, window, state !== undefined && state !== "hidden");
  const utils = trpc.useUtils();
  const make = trpc.catchUp.brief.useMutation({
    onSuccess: (result) => {
      if (result.status === "ok") {
        utils.catchUp.cachedBrief.setData({ workspaceId, window }, { brief: result.brief, newSince: 0 });
        setAnnouncement(`Brief ready, ${result.brief.sources.length} ${result.brief.sources.length === 1 ? "source" : "sources"}.`);
      }
    },
  });
  const [announcement, setAnnouncement] = useState("");
  const panel = useRef<HTMLElement>(null);
  const requested = useRef(new Set<string>());
  const eligible = changes ? eligibleCount(changes.sections) : 0;
  // A window is one request: the preset, or the visit's start.
  const windowKey = changes ? `${workspaceId}:${window}:${window === "visit" ? changes.from : ""}` : null;
  const brief = cached.data?.brief ?? null;
  const reset = make.reset;

  // A new window starts without the last one's result.
  useEffect(() => { reset(); }, [windowKey, reset]);

  // FR-24: no model call until the brief is in view (at once on a desktop,
  // where it is above the fold), and at most once per window.
  const wanted = Boolean(windowKey && ready && cached.data && !brief && eligible >= BRIEF_MIN_CHANGES);
  const mutate = make.mutate;
  useEffect(() => {
    const node = panel.current;
    if (!wanted || !windowKey || !node || requested.current.has(windowKey)) return;
    const request = () => {
      if (requested.current.has(windowKey)) return;
      requested.current.add(windowKey);
      mutate({ workspaceId, window });
    };
    if (typeof IntersectionObserver === "undefined") { request(); return; }
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); request(); } });
    observer.observe(node);
    return () => observer.disconnect();
  }, [wanted, windowKey, workspaceId, window, mutate]);

  if (state === "hidden") return null;
  const count = changes?.total ?? 0;
  const notReady = ai.data && !ready ? aiStateMessage(ai.data, ai.data.workspaceName, { long: true }) : null;
  const retry = () => make.mutate({ workspaceId, window });

  let body: ReactNode = null;
  if (make.isPending) {
    body = <div role="status" className="space-y-2.5">
      <p className="m-0 text-[0.8125rem] text-text-secondary">Reading {count} {count === 1 ? "change" : "changes"}…</p>
      {[92, 80, 64].map((width) => <span key={width} aria-hidden="true" style={{ width: `${width}%` }} className="block h-3.5 rounded-full bg-surface-active motion-safe:animate-pulse" />)}
    </div>;
  } else if (brief) {
    body = <BriefBody brief={brief} newSince={cached.data?.newSince ?? 0} updating={make.isPending} onUpdate={retry} />;
  } else if (notReady) {
    body = <p className="m-0 text-[0.8125rem] text-text-secondary">{notReady}</p>;
  } else if (make.error) {
    body = <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="alert" className="m-0 text-[0.8125rem] text-text-secondary">{make.error.message || AI_COPY.error}</p>
      <Button size="sm" variant="secondary" onClick={retry}>Try again</Button>
    </div>;
  } else if (make.data?.status === "not_found") {
    body = <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="m-0 text-[0.8125rem] text-text-secondary">{AI_COPY.briefInvalid}</p>
      <Button size="sm" variant="secondary" onClick={retry}>Try again</Button>
    </div>;
  } else if (changes && (make.data?.status === "too_little" || eligible < BRIEF_MIN_CHANGES)) {
    body = <p className="m-0 text-[0.8125rem] text-text-secondary">{AI_COPY.tooLittle}</p>;
  } else if (changes && cached.data && ready) {
    body = <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="m-0 text-[0.8125rem] text-text-secondary">A short AI summary of {count} {count === 1 ? "change" : "changes"}, with sources.</p>
      <Button size="sm" variant="primary" onClick={retry} icon={<Sparkles size={14} aria-hidden="true" />}>Make brief</Button>
    </div>;
  } else {
    body = <div role="status" aria-label="Loading the brief" className="space-y-2.5">
      {[88, 70].map((width) => <span key={width} aria-hidden="true" style={{ width: `${width}%` }} className="block h-3.5 rounded-full bg-surface-active motion-safe:animate-pulse" />)}
    </div>;
  }

  return <section ref={panel} aria-labelledby="brief-heading" className="min-w-0 pt-8">
    <SectionLabel id="brief-heading" className="mb-3.5">Brief</SectionLabel>
    <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:px-[22px]">
      <AiAvailability workspaceId={workspaceId} feature="CATCH_UP">{body}</AiAvailability>
    </div>
    <p aria-live="polite" className="sr-only">{announcement}</p>
  </section>;
}

// The brief's sources, for the page's right rail (F3.4; NFR-6 folds them on phones).
export function BriefSources({ workspaceId, window }: { workspaceId: string; window: CatchUpWindow }) {
  const ai = useAiState(workspaceId);
  const state = ai.data?.state;
  const cached = useCachedBrief(workspaceId, window, state !== undefined && state !== "hidden");
  const sources = cached.data?.brief?.sources ?? [];
  if (!sources.length) return null;
  return <SourceList sources={sources} />;
}
