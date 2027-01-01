"use client";

import { useEffect, useId, useState } from "react";

import type { AiSettingsView } from "@repo/validators/intelligence";
import { ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { WorkspaceSection } from "@/components/workspace/WorkspaceSettings";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { AI_COPY } from "@/lib/ai/labels";
import { trpc } from "@/lib/trpc/api-client";

import { EnableAiDialog } from "./EnableAiDialog";
import { UsagePanel } from "./UsagePanel";

// Workspace settings > Intelligence (H6 FRD, F1, FR-1 to FR-3, FR-8): the
// switch with its disclosure, who changed it and when, and the usage panel.
// Every member sees the state; managers turn AI on (after the disclosure),
// accept new terms, turn it off (no dialog, with Undo for 10 seconds) and
// see usage. Live: intelligence.changed refreshes intelligence.settings and
// intelligence.usage in every open tab of the workspace.

const UNDO_MS = 10_000;

type Phase = "on" | "off" | "paused";

export function settingsPhase(view: Pick<AiSettingsView, "enabled" | "termsVersion" | "currentTermsVersion">): Phase {
  if (!view.enabled) return "off";
  return view.termsVersion === view.currentTermsVersion ? "on" : "paused";
}

const PILL: Record<Phase, { tone: StatusTone; label: string }> = {
  on: { tone: "decided", label: "On" },
  off: { tone: "neutral", label: "Off" },
  paused: { tone: "attention", label: "Paused" },
};

const dateOf = (value: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));

export function changedLine(view: Pick<AiSettingsView, "enabled" | "changedBy" | "changedAt">): string {
  if (!view.changedAt) return "Off. Nothing in this workspace is sent to an AI model.";
  const who = view.changedBy ?? "A former member";
  return `${view.enabled ? "Turned on" : "Turned off"} by ${who} on ${dateOf(view.changedAt)}.`;
}

function settingsError(error: { data?: { code?: string } | null; message: string } | null): string | null {
  if (!error) return null;
  switch (error.data?.code) {
    case "FORBIDDEN": return "Only admins and the owner can change this.";
    case "TOO_MANY_REQUESTS": return "Too many changes. Wait a minute and try again.";
    case "PRECONDITION_FAILED":
    case "BAD_REQUEST": return error.message;
    default: return "Could not save. Try again.";
  }
}

export function IntelligenceSettings({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const settings = trpc.intelligence.settings.useQuery({ workspaceId }, { staleTime: 30_000 });
  if (settings.error) {
    if (settings.error.data?.code === "SERVICE_UNAVAILABLE") return null;
    return <WorkspaceSection id="intelligence-title" title="Intelligence">
      <ErrorState title="Could not load the AI settings" description="Please try again in a moment." onRetry={() => void settings.refetch()} retrying={settings.isFetching} />
    </WorkspaceSection>;
  }
  if (!settings.data) return null;
  return <IntelligenceSettingsCard workspaceId={workspaceId} view={settings.data} editable={canManage && settings.data.canManage} />;
}

function IntelligenceSettingsCard({ workspaceId, view, editable }: { workspaceId: string; view: AiSettingsView; editable: boolean }) {
  const hintId = useId();
  const utils = trpc.useUtils();
  const workspace = useWorkspaceDetail(workspaceId);
  const name = workspace.data?.name ?? "this workspace";
  const [dialog, setDialog] = useState(false);
  const [undo, setUndo] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const setEnabled = trpc.intelligence.setEnabled.useMutation({
    onSuccess: (data) => {
      utils.intelligence.settings.setData({ workspaceId }, data);
      void utils.intelligence.state.invalidate({ workspaceId });
      void utils.intelligence.usage.invalidate({ workspaceId });
    },
  });
  const phase = settingsPhase(view);
  const busy = setEnabled.isPending;
  const error = settingsError(setEnabled.error);

  // Undo stays offered for 10 seconds after turning AI off (F1.3).
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(false), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const turnOn = (after: string) => {
    setMessage(null);
    setEnabled.mutate({ workspaceId, enabled: true, acceptTerms: true }, {
      onSuccess: () => { setDialog(false); setUndo(false); setMessage(after); },
    });
  };
  const turnOff = () => {
    setMessage(null);
    setEnabled.mutate({ workspaceId, enabled: false }, { onSuccess: () => { setUndo(true); setMessage(AI_COPY.turnedOff); } });
  };

  return <WorkspaceSection id="intelligence-title" title="Intelligence" intro="Catch me up, Ask, Draft a decision and decision checks read your workspace's record and cite every source. Off until a manager turns it on.">
    <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
      {!view.configured ? <div>
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
          AI <StatusPill tone="neutral" className="!py-px text-[11px]">Not set up</StatusPill>
        </p>
        <p className="m-0 mt-1 text-[0.8125rem] leading-5 text-text-muted">{AI_COPY.notConfiguredMore}</p>
      </div> : <>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-[1_1_16rem]">
            <p className="m-0 flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
              <span className="wrap-anywhere">Use AI in {name}</span>
              <StatusPill tone={PILL[phase].tone} className="!py-px text-[11px]">{PILL[phase].label}</StatusPill>
            </p>
            <p id={hintId} className="m-0 mt-1 text-[0.8125rem] leading-5 text-text-muted">
              {phase === "paused" ? `${AI_COPY.paused} ` : ""}{changedLine(view)}
            </p>
          </div>
          {editable ? <button
            type="button"
            role="switch"
            aria-checked={view.enabled}
            aria-label={`Use AI in ${name}`}
            aria-describedby={hintId}
            disabled={busy}
            onClick={() => { setUndo(false); setMessage(null); if (view.enabled) turnOff(); else setDialog(true); }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 ${view.enabled ? "border-transparent bg-brand-action" : "border-control-border bg-surface-active"}`}
          >
            <span aria-hidden="true" className={`inline-block size-[18px] rounded-full bg-surface shadow-card transition-transform duration-150 ease-out motion-reduce:transition-none ${view.enabled ? "translate-x-[22px]" : "translate-x-[3px]"}`} />
          </button> : null}
        </div>
        {phase === "paused" && editable ? <div className="mt-4">
          <Button variant="primary" disabled={busy} onClick={() => setDialog(true)}>Review the new terms</Button>
        </div> : null}
        {error && !dialog ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{error}</p> : null}
        {message && !error ? <p role="status" className="m-0 mt-3 flex flex-wrap items-center gap-2 text-[0.8125rem] text-text-secondary">
          {message}
          {undo && !view.enabled ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => turnOn("AI is back on.")}>Undo</Button> : null}
        </p> : null}
        {editable ? <UsagePanel workspaceId={workspaceId} /> : null}
      </>}
      {!editable ? <p className="m-0 mt-4 border-t border-border-subtle pt-3 text-[0.8125rem] text-text-muted">Only admins and the owner can change this.</p> : null}
    </div>
    {dialog ? <EnableAiDialog
      workspaceName={name}
      terms={view.state.terms}
      renewing={phase === "paused"}
      busy={busy}
      error={error}
      onConfirm={() => turnOn(phase === "paused" ? "New terms accepted. AI is on." : `AI is on in ${name}.`)}
      onClose={() => { setDialog(false); setEnabled.reset(); }}
    /> : null}
  </WorkspaceSection>;
}
