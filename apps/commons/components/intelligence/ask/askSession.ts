import { ASK_QUESTION_MAX, ASK_SCOPE_KINDS, askScopeSchema, type AskAnswer, type AskScope, type AskScopeKind } from "@repo/validators/intelligence";

// The Ask thread of one tab (H6 FRD, F4.5, FR-31): questions and answers
// stay in sessionStorage under ask:<workspaceId>, newest last, up to 20;
// Clear empties it, and a new tab starts empty. Nothing is sent to the
// server to keep them.

export const ASK_SESSION_MAX = 20;
export const askSessionKey = (workspaceId: string) => `ask:${workspaceId}`;

// A scope as the chip shows it: the label is display text only; the server
// resolves the scope's real name and checks access.
export type AskScopeChip = AskScope & { label: string };

export type AskEntry = {
  id: string;
  question: string;
  scope: AskScopeChip | null;
  answer: AskAnswer;
  at: string;
};

export const SCOPE_NAMES: Record<AskScopeKind, string> = { decision: "this decision", page: "this page", channel: "this channel" };
export const ASK_SCOPE_ACTIONS: Record<AskScopeKind, string> = {
  decision: "Ask about this decision",
  page: "Ask about this page",
  channel: "Ask about this channel",
};

type ReadStorage = Pick<Storage, "getItem"> | undefined;
type WriteStorage = Pick<Storage, "setItem" | "removeItem"> | undefined;

function isEntry(value: unknown): value is AskEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<AskEntry>;
  return typeof entry.id === "string" && typeof entry.question === "string" && typeof entry.at === "string"
    && Boolean(entry.answer) && typeof entry.answer === "object" && Array.isArray(entry.answer?.paragraphs) && Array.isArray(entry.answer?.sources);
}

export function readAskSession(storage: ReadStorage, workspaceId: string): AskEntry[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(askSessionKey(workspaceId)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isEntry).slice(-ASK_SESSION_MAX) : [];
  } catch {
    return [];
  }
}

export function writeAskSession(storage: WriteStorage, workspaceId: string, entries: AskEntry[]): void {
  try {
    if (!entries.length) storage?.removeItem(askSessionKey(workspaceId));
    else storage?.setItem(askSessionKey(workspaceId), JSON.stringify(entries.slice(-ASK_SESSION_MAX)));
  } catch {
    // Storage can be full or unavailable (private windows); the thread still shows.
  }
}

// Newest last, the oldest dropped past 20.
export function appendEntry(entries: AskEntry[], entry: AskEntry): AskEntry[] {
  return [...entries, entry].slice(-ASK_SESSION_MAX);
}

// ?scope=decision:<id> (or page:, channel:).
export function parseScopeParam(value: string | null | undefined): AskScope | null {
  if (!value) return null;
  const [kind, id] = value.split(":", 2);
  if (!kind || !(ASK_SCOPE_KINDS as readonly string[]).includes(kind)) return null;
  const parsed = askScopeSchema.safeParse({ kind, id });
  return parsed.success ? parsed.data : null;
}

const LABEL_MAX = 120;

// The Ask page with the question and the scope filled (FR-25).
export function askHref(workspaceId: string, options: { question?: string; scope?: AskScope | null; label?: string | null } = {}): string {
  const params = new URLSearchParams();
  const question = options.question?.replace(/\s+/g, " ").trim().slice(0, ASK_QUESTION_MAX);
  if (question) params.set("q", question);
  if (options.scope) {
    params.set("scope", `${options.scope.kind}:${options.scope.id}`);
    const label = options.label?.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);
    if (label) params.set("label", label);
  }
  const query = params.toString();
  return `/workspace/${encodeURIComponent(workspaceId)}/ask${query ? `?${query}` : ""}`;
}

// The chip's text: the scope's name, or "this decision" without one.
export function scopeChipLabel(scope: AskScope, label?: string | null): string {
  const text = label?.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);
  return text || SCOPE_NAMES[scope.kind];
}

// "Answer ready, 3 sources" (NFR-5), announced once in a polite region.
export function answerAnnouncement(answer: AskAnswer): string {
  if (answer.status === "NOT_FOUND") return "Commons doesn't have a record of that yet.";
  const count = answer.sources.length;
  return `Answer ready, ${count} ${count === 1 ? "source" : "sources"}`;
}
