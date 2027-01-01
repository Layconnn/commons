"use client";

import { Menu } from "@chakra-ui/react";
import { Sparkles } from "lucide-react";
import { useCallback, useId } from "react";

import type { DraftSource } from "@repo/validators/intelligence";
import { useAiState } from "@/components/intelligence/useAiState";
import { Button } from "@/components/ui/Button";
import { menuItemClasses } from "@/components/ui/overlay";
import { aiStateMessage, FEATURE_LABELS } from "@/lib/ai/labels";
import { trpc } from "@/lib/trpc/api-client";
import { DraftSheet } from "./DraftSheet";
import { startDraft, useDraftSheet, useDraftSheetHost } from "./useDecisionDraft";

// "Draft a decision" from a discussion, a message (and its thread), a page,
// or a selection in the page editor (H6 FRD, F5.1, FR-1, FR-32). variant
// "menu" is a menu item; "button" a panel button, or the selection toolbar's
// button for a selection. Only readers see the entry points, and the server
// checks again. When AI is not ready the entry point shows its one state
// (FR-1) instead, and it is absent when the member hides AI features.
const LABEL = FEATURE_LABELS.DRAFT;

const toolbarClasses = "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-[8px] px-2.5 text-[0.8125rem] font-medium text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-55";

export function DraftDecisionAction({ workspaceId, source, variant = "menu", onDone }: {
  workspaceId: string;
  source: DraftSource;
  variant?: "menu" | "button";
  // Menus close themselves when the sheet opens.
  onDone?: () => void;
}) {
  const ai = useAiState(workspaceId);
  const utils = trpc.useUtils();
  const sheet = useDraftSheet();
  const hosting = useDraftSheetHost();
  const noteId = useId();
  const blockKey = source.blockIds?.join(",") ?? "";

  const request = useCallback((input: { workspaceId: string; source: DraftSource }) => {
    startDraft(input.workspaceId, input.source, () => utils.client.draft.create.mutate(input));
  }, [utils]);
  const open = useCallback(() => {
    request({ workspaceId, source: { kind: source.kind, id: source.id, ...(blockKey ? { blockIds: blockKey.split(",") } : {}) } });
    onDone?.();
  }, [request, workspaceId, source.kind, source.id, blockKey, onDone]);

  const host = hosting && sheet ? <DraftSheet key={sheet.key} sheet={sheet} onRetry={() => request({ workspaceId: sheet.workspaceId, source: sheet.source })} /> : null;
  const state = ai.data;
  if (!state || state.state === "hidden") return host;
  const unavailable = state.state === "ready" ? null : aiStateMessage(state, state.workspaceName);

  if (variant === "menu") {
    return <>
      <Menu.Item
        value="draft-decision"
        disabled={Boolean(unavailable)}
        // The menu closes and returns focus to its button first; the sheet then opens and takes focus.
        onSelect={() => window.setTimeout(open, 0)}
        unstyled
        className={`${menuItemClasses} cursor-pointer data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60 ${unavailable ? "!items-start py-1.5" : ""}`}
      >
        <Sparkles size={15} aria-hidden="true" className={unavailable ? "mt-0.5 shrink-0" : "shrink-0"} />
        {unavailable ? <span className="min-w-0"><span className="block">{LABEL}</span><span className="block text-xs text-text-muted">{unavailable}</span></span> : LABEL}
      </Menu.Item>
      {host}
    </>;
  }

  if (source.kind === "selection") {
    return <>
      <button
        type="button"
        disabled={Boolean(unavailable)}
        title={unavailable ?? "Draft a decision from the selected text with AI"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={open}
        className={toolbarClasses}
      >
        <Sparkles size={15} aria-hidden="true" className="shrink-0 text-brand-link" />
        {LABEL}
      </button>
      {host}
    </>;
  }

  return <>
    <div className="min-w-0">
      <Button variant="secondary" size="md" className="w-full justify-center" onClick={open} disabled={Boolean(unavailable)} aria-describedby={unavailable ? noteId : undefined} icon={<Sparkles size={15} aria-hidden="true" className="text-brand-link" />}>{LABEL}</Button>
      {unavailable ? <p id={noteId} className="mt-1.5 text-xs leading-5 text-text-muted">{unavailable}</p> : null}
    </div>
    {host}
  </>;
}
