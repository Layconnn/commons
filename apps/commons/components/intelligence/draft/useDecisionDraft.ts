"use client";

import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from "react";
import type { UseFormReturn } from "react-hook-form";

import { DECISION_TYPES, type DecisionType } from "@repo/validators/decision";
import type { DraftResult, DraftSource, DraftTarget } from "@repo/validators/intelligence";
import type { DecisionDraft as DecisionFormDraft } from "@/components/decision/decisionFields";
import { messagePromoteHref } from "@/components/conversation/MessagePromotion";
import { pageProposeHref } from "@/components/pages/decisions/decisionCopy";
import { DRAFT_TOKEN_TTL_MS } from "@/lib/ai/limits";

// Draft a decision on the client (H6 TDD, Draft a decision; FRD F5, FR-34).
//
// 1. The sheet: one draft at a time, in a small store outside React, so the
//    request and its result survive the menu or the selection toolbar that
//    opened it unmounting (a phone's toolbar leaves with the editor's focus).
//    Every mounted DraftDecisionAction offers to host the sheet; the oldest
//    one still mounted renders it.
// 2. Use this draft: the form values go to sessionStorage under
//    draft:<token> and the matching create flow opens with ?draft=<token>;
//    useDecisionDraft (CreateDecisionForm's prefill slot) fills the form once
//    and hands the token to decision.create, which marks the proposal
//    AI-assisted only if the token is this member's for this source.

// ---------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------

export type DraftSheet = {
  key: number;
  workspaceId: string;
  source: DraftSource;
  status: "loading" | "ready" | "error";
  result: DraftResult | null;
  error: string | null;
};

type Snapshot = { sheet: DraftSheet | null; host: string | null };

let snapshot: Snapshot = { sheet: null, host: null };
const hosts: string[] = [];
const listeners = new Set<() => void>();
let nextKey = 1;

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const serverSnapshot: Snapshot = { sheet: null, host: null };

export function useDraftSheet(): DraftSheet | null {
  return useSyncExternalStore(subscribe, () => snapshot, () => serverSnapshot).sheet;
}

// Whether this mounted action renders the sheet.
export function useDraftSheetHost(): boolean {
  const id = useId();
  useEffect(() => {
    hosts.push(id);
    set({ host: hosts[0] ?? null });
    return () => {
      const index = hosts.indexOf(id);
      if (index >= 0) hosts.splice(index, 1);
      set({ host: hosts[0] ?? null });
    };
  }, [id]);
  return useSyncExternalStore(subscribe, () => snapshot, () => serverSnapshot).host === id;
}

type ClientError = { message?: string; data?: { code?: string } | null };

const SHOWN_CODES = new Set(["PRECONDITION_FAILED", "FORBIDDEN", "NOT_FOUND", "BAD_REQUEST", "SERVICE_UNAVAILABLE"]);

// The server's words for refusals it phrases for members; a fixed sentence otherwise.
export function draftErrorMessage(error: unknown): string {
  const { message, data } = (error ?? {}) as ClientError;
  if (data?.code === "TOO_MANY_REQUESTS") return "You've asked for several drafts in a minute. Try again shortly.";
  if (data?.code && SHOWN_CODES.has(data.code) && message) return message;
  return "AI couldn't draft this. Try again.";
}

export function startDraft(workspaceId: string, source: DraftSource, request: () => Promise<DraftResult>): void {
  const key = nextKey++;
  set({ sheet: { key, workspaceId, source, status: "loading", result: null, error: null } });
  request().then(
    (result) => { if (snapshot.sheet?.key === key) set({ sheet: { ...snapshot.sheet, status: "ready", result } }); },
    (error: unknown) => { if (snapshot.sheet?.key === key) set({ sheet: { ...snapshot.sheet, status: "error", error: draftErrorMessage(error) } }); },
  );
}

export function closeDraft(): void {
  set({ sheet: null });
}

// For tests.
export function resetDraftSheet(): void {
  hosts.length = 0;
  snapshot = { sheet: null, host: null };
}

// ---------------------------------------------------------------------------
// Use this draft
// ---------------------------------------------------------------------------

export type StoredDraft = {
  workspaceId: string;
  question: string;
  outcome: string;
  type: DecisionType;
  fields: Record<string, string>;
  sourceCount: number;
  expiresAt: number;
};

const PREFIX = "draft:";
const QUESTION_MAX = 240;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isStoredDraft(value: unknown): value is StoredDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  return typeof draft.workspaceId === "string" && typeof draft.question === "string" && typeof draft.outcome === "string"
    && (DECISION_TYPES as readonly unknown[]).includes(draft.type) && typeof draft.sourceCount === "number" && typeof draft.expiresAt === "number"
    && Boolean(draft.fields) && typeof draft.fields === "object" && Object.values(draft.fields as object).every((field) => typeof field === "string");
}

export function readStoredDraft(token: string, now = Date.now()): StoredDraft | null {
  try {
    const raw = storage()?.getItem(`${PREFIX}${token}`);
    const value: unknown = raw ? JSON.parse(raw) : null;
    return isStoredDraft(value) && value.expiresAt > now ? value : null;
  } catch {
    return null;
  }
}

// The draft as the create form's values, kept for this tab until the token expires.
export function storeDraft(token: string, workspaceId: string, result: DraftResult, now = Date.now()): boolean {
  const store = storage();
  if (!store) return false;
  const question = (result.draft.question?.text ?? "").replace(/\s+/g, " ").trim();
  const value: StoredDraft = {
    workspaceId,
    question: question.length > QUESTION_MAX ? `${question.slice(0, QUESTION_MAX - 1).trimEnd()}…` : question,
    outcome: result.draft.outcome?.text ?? "",
    type: result.draft.type,
    fields: result.fields,
    sourceCount: result.sourceCount,
    expiresAt: now + DRAFT_TOKEN_TTL_MS,
  };
  try {
    // Drafts this tab no longer needs go first.
    for (let index = store.length - 1; index >= 0; index -= 1) {
      const key = store.key(index);
      if (key?.startsWith(PREFIX) && !readStoredDraft(key.slice(PREFIX.length), now)) store.removeItem(key);
    }
    store.setItem(`${PREFIX}${token}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// The create flow a draft opens (FR-34): the discussion's form, the
// message's promote dialog, or the page's propose dialog.
export function draftHref(workspaceId: string, target: DraftTarget, token: string): string {
  const draft = `draft=${encodeURIComponent(token)}`;
  if (target.kind === "discussion") return `/workspace/${workspaceId}/discussions/${target.discussionId}?${draft}`;
  if (target.kind === "message") return `${messagePromoteHref(workspaceId, target.conversationId, target.messageId)}&${draft}`;
  return `${pageProposeHref(workspaceId, target.pageId, target.blockId, target.quote)}&${draft}`;
}

// The raw entry, read where React can render it (a string, so it is stable).
const noSubscribe = () => () => undefined;
function useStoredDraft(token: string | null): StoredDraft | null {
  const raw = useSyncExternalStore(noSubscribe, () => {
    if (!token) return null;
    try {
      return storage()?.getItem(`${PREFIX}${token}`) ?? null;
    } catch {
      return null;
    }
  }, () => null);
  return useMemo(() => (raw && token ? readStoredDraft(token) : null), [raw, token]);
}

// The number of sources a kept draft read, for the banner.
export function useStoredDraftCount(token: string | null): number | null {
  return useStoredDraft(token)?.sourceCount ?? null;
}

// CreateDecisionForm's prefill slot: fills the form once per ?draft=<token>
// this tab kept, opens it, and returns the token for decision.create.
export function useDecisionDraft(
  params: Pick<URLSearchParams, "get"> | null,
  form: UseFormReturn<DecisionFormDraft>,
  onPrefill?: () => void,
  workspaceId?: string,
): { token: string; sourceCount: number } | null {
  const token = params?.get("draft") ?? null;
  const stored = useStoredDraft(token);
  const usable = stored && token && (!workspaceId || stored.workspaceId === workspaceId) ? stored : null;
  const filled = useRef<string | null>(null);
  useEffect(() => {
    if (!usable || !token || filled.current === token) return;
    filled.current = token;
    // The draft's own words win over a question suggested by a quote.
    form.setValue("type", usable.type, { shouldDirty: true });
    if (usable.question) form.setValue("question", usable.question, { shouldDirty: true });
    if (usable.outcome) form.setValue("outcome", usable.outcome, { shouldDirty: true });
    form.setValue("fields", { ...form.getValues("fields"), ...usable.fields }, { shouldDirty: true });
    onPrefill?.();
    requestAnimationFrame(() => form.setFocus("question"));
  }, [usable, token, form, onPrefill]);
  return useMemo(() => (usable && token ? { token, sourceCount: usable.sourceCount } : null), [usable, token]);
}
