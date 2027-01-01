"use client";

import { FileText, Hash, Scale, Sparkles, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { ASK_QUESTION_MAX, ASK_QUESTION_MIN, type AskScopeKind } from "@repo/validators/intelligence";

import { AiAvailability } from "@/components/intelligence/AiAvailability";
import { IntelligenceShell } from "@/components/intelligence/IntelligenceShell";
import { SourceList } from "@/components/intelligence/SourceList";
import { useAiState } from "@/components/intelligence/useAiState";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { trpc } from "@/lib/trpc/api-client";

import { AskAnswer } from "./AskAnswer";
import {
  answerAnnouncement, appendEntry, parseScopeParam, readAskSession, scopeChipLabel, writeAskSession,
  type AskEntry, type AskScopeChip,
} from "./askSession";

// Ask the workspace (H6 FRD, F4, FR-25 to FR-31): a question in plain words,
// answered from the record with numbered citations, decision cards and the
// sources. ?q= fills (and asks) the question and ?scope=decision:<id> (or
// page:, channel:) the scope. The thread lives in this tab only (FR-31).

const storage = () => (typeof window === "undefined" ? undefined : window.sessionStorage);
const SCOPE_ICONS: Record<AskScopeKind, typeof Scale> = { decision: Scale, page: FileText, channel: Hash };

export function AskPage({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const ai = useAiState(workspaceId);
  const workspace = useWorkspaceDetail(workspaceId);
  const workspaceName = ai.data?.workspaceName || workspace.data?.name || "this workspace";
  const ask = trpc.ask.ask.useMutation();

  const [entries, setEntries] = useState<AskEntry[]>([]);
  const [question, setQuestion] = useState(() => params?.get("q")?.slice(0, ASK_QUESTION_MAX) ?? "");
  const [scope, setScope] = useState<AskScopeChip | null>(() => {
    const parsed = parseScopeParam(params?.get("scope"));
    return parsed ? { ...parsed, label: scopeChipLabel(parsed, params?.get("label")) } : null;
  });
  const [pending, setPending] = useState<{ question: string; scope: AskScopeChip | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const autoAsk = useRef(Boolean(params?.get("q")?.trim()));
  const fieldId = useId();
  const hintId = useId();

  // The thread of this tab, read once storage is available (not while rendering on the server).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEntries(readAskSession(storage(), workspaceId));
  }, [workspaceId]);

  // ?q= leaves the address once read, so a reload does not ask again.
  useEffect(() => {
    if (!params?.get("q")) return;
    const next = new URLSearchParams(params.toString());
    next.delete("q");
    router.replace(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (text: string, chip: AskScopeChip | null) => {
    const trimmed = text.replace(/\s+/g, " ").trim();
    if (pending) return;
    if (trimmed.length < ASK_QUESTION_MIN) {
      setError("Ask a question of at least 3 characters.");
      fieldRef.current?.focus();
      return;
    }
    setError(null);
    setAnnouncement("");
    setPending({ question: trimmed, scope: chip });
    try {
      const answer = await ask.mutateAsync({ workspaceId, question: trimmed, ...(chip ? { scope: { kind: chip.kind, id: chip.id } } : {}) });
      const entry: AskEntry = { id: crypto.randomUUID(), question: trimmed, scope: chip, answer, at: new Date().toISOString() };
      setEntries((current) => {
        const next = appendEntry(current, entry);
        writeAskSession(storage(), workspaceId, next);
        return next;
      });
      setQuestion("");
      setAnnouncement(answerAnnouncement(answer));
    } catch (caught) {
      // The server's words: the AI state (FR-1), the free-terms notice (FR-30) or a failure (FR-10).
      setError(caught instanceof Error && caught.message ? caught.message : "AI couldn't answer that. Try again.");
      setQuestion(trimmed);
    } finally {
      setPending(null);
    }
  };

  // A question from Cmd-K (or a link) is asked once AI is ready.
  useEffect(() => {
    if (!autoAsk.current || ai.data?.state !== "ready") return;
    autoAsk.current = false;
    void submit(question, scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai.data?.state]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit(question, scope);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit(question, scope);
    }
  };
  const clearScope = () => {
    setScope(null);
    const next = new URLSearchParams(params?.toString() ?? "");
    next.delete("scope");
    next.delete("label");
    router.replace(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
    fieldRef.current?.focus();
  };
  const clear = () => {
    setEntries([]);
    writeAskSession(storage(), workspaceId, []);
    setAnnouncement("Cleared the questions and answers of this tab.");
    fieldRef.current?.focus();
  };

  const latest = entries.at(-1);
  const rail = !pending && latest && latest.answer.status !== "NOT_FOUND" && latest.answer.sources.length ? latest : null;
  const placeholder = `Ask about decisions, discussions, channels and pages in ${workspaceName}`;
  const ScopeIcon = scope ? SCOPE_ICONS[scope.kind] : Sparkles;

  return <IntelligenceShell
    title="Ask"
    description={<>Ask about decisions, discussions, channels and pages in {workspaceName}. Answers cite their sources.</>}
    actions={entries.length ? <Button variant="ghost" size="sm" onClick={clear}>Clear</Button> : undefined}
    aside={rail && ai.data?.state !== "hidden" ? <div className="sticky top-20 hidden xl:block">
      <SectionLabel as="h2">Sources of the latest answer</SectionLabel>
      <div className="mt-3"><SourceList sources={rail.answer.sources} skippedPrivate={rail.answer.skippedPrivate} /></div>
    </div> : undefined}
  >
    <AiAvailability workspaceId={workspaceId} feature="ASK">
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>

      {entries.length || pending ? <ol aria-label="Questions and answers" className="m-0 flex list-none flex-col gap-8 p-0">
        {entries.map((entry) => <li key={entry.id} className="canopy-rise flex min-w-0 flex-col gap-3">
          <Question text={entry.question} scope={entry.scope} />
          <AskAnswer workspaceId={workspaceId} question={entry.question} answer={entry.answer}
            onFollowUp={(followUp) => void submit(followUp, entry.scope)} followUpsDisabled={Boolean(pending)}
            sourcesClassName={entry === rail ? "xl:hidden" : ""} />
        </li>)}
        {pending ? <li className="flex min-w-0 flex-col gap-3">
          <Question text={pending.question} scope={pending.scope} />
          <div className="border-l-2 border-border pl-4 sm:pl-5">
            <p role="status" className="m-0 flex items-center gap-2.5 text-[0.875rem] text-text-secondary">
              <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-border border-t-live motion-reduce:animate-none" />
              Searching the record…
            </p>
            <div aria-hidden="true" className="mt-3 flex flex-col gap-2 motion-safe:animate-pulse">
              <span className="h-3 w-11/12 rounded bg-surface-active" />
              <span className="h-3 w-4/5 rounded bg-surface-active" />
              <span className="h-3 w-2/3 rounded bg-surface-active" />
            </div>
          </div>
        </li> : null}
      </ol> : <div className="rounded-2xl border border-dashed border-border px-5 py-6">
        <p className="m-0 flex items-center gap-2 font-serif text-[1.25rem] leading-snug text-text-primary"><Sparkles size={18} aria-hidden="true" className="text-text-muted" />What would you like to know?</p>
        <p className="m-0 mt-1.5 max-w-[60ch] text-sm leading-6 text-text-secondary">Ask in plain words, such as “What did we decide about search?” or “Why did we pick Postgres?”. Commons reads what you can open and cites every source.</p>
      </div>}

      <form onSubmit={onSubmit} aria-label="Ask Commons" className={`${entries.length || pending ? "mt-8" : "mt-5"} canopy-field-frame rounded-2xl border border-border-subtle bg-surface p-3 shadow-card sm:p-4`}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="type-canopy-label text-[11px]">Asking about</span>
          <span className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full bg-surface-active py-0.5 pl-2.5 pr-1 text-xs font-medium text-text-secondary">
            <ScopeIcon size={13} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 truncate">{scope ? scope.label : `Workspace · ${workspaceName}`}</span>
            {scope ? <button type="button" onClick={clearScope} aria-label={`Remove the scope ${scope.label}`}
              className="grid size-6 shrink-0 place-items-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
              <X size={13} aria-hidden="true" />
            </button> : <span className="w-1.5" aria-hidden="true" />}
          </span>
        </div>
        <label htmlFor={fieldId} className="sr-only">{placeholder}</label>
        <textarea
          id={fieldId}
          ref={fieldRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          maxLength={ASK_QUESTION_MAX}
          placeholder={placeholder}
          aria-describedby={hintId}
          aria-invalid={error ? true : undefined}
          className="canopy-inset mt-2 block w-full resize-none border-0 bg-transparent px-1 py-1.5 text-[0.9375rem] leading-6 text-text-primary placeholder:text-text-muted"
        />
        {error ? <p role="alert" className="m-0 mt-1 px-1 text-[0.8125rem] leading-5 text-danger">{error}</p> : null}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p id={hintId} className="m-0 px-1 text-xs text-text-muted"><span className="max-sm:hidden">Enter to ask · Shift+Enter for a new line · </span>{question.length}/{ASK_QUESTION_MAX}</p>
          <Button type="submit" variant="primary" size="sm" disabled={Boolean(pending)}>{pending ? "Asking…" : "Ask"}</Button>
        </div>
      </form>
    </AiAvailability>
  </IntelligenceShell>;
}

// The member's question, with the scope it was asked in.
function Question({ text, scope }: { text: string; scope: AskScopeChip | null }) {
  return <div className="flex min-w-0 flex-col items-end gap-1">
    <h2 className="m-0 max-w-[min(36rem,100%)] rounded-2xl rounded-br-md bg-surface-active px-4 py-2.5 text-[0.9375rem] font-medium leading-6 text-text-primary wrap-anywhere">{text}</h2>
    {scope ? <p className="m-0 text-xs text-text-muted">About {scope.label}</p> : null}
  </div>;
}
