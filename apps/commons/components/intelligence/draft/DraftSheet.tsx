"use client";

import { LoaderCircle, RotateCcw, Sparkles, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { DECISION_TYPE_LABELS } from "@repo/validators/decision";
import type { CitedText as CitedTextValue, DraftResult, DraftSource, SourceView } from "@repo/validators/intelligence";
import { AiFeedback } from "@/components/intelligence/AiFeedback";
import { CitedText } from "@/components/intelligence/CitedText";
import { SourceList } from "@/components/intelligence/SourceList";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { dialogTitleClasses, scrimClasses } from "@/components/ui/overlay";
import { draftedLabel } from "@/lib/ai/labels";
import { closeDraft, draftHref, storeDraft, type DraftSheet as DraftSheetState } from "./useDecisionDraft";

// The draft sheet (H6 FRD, F5.2, F5.3, FR-33, FR-34, NFR-5, NFR-6): "Reading
// the replies…", then the draft, every field with its citations, fields the
// record does not support marked "Not found in the discussion", the sources,
// Use this draft and Discard. A side sheet from 640 px, full screen on
// phones. Focus stays inside, Escape discards, and focus returns to what
// opened it.

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const READING: Record<DraftSource["kind"], string> = {
  discussion: "Reading the discussion and its replies…",
  message: "Reading the message, its thread and the messages around it…",
  page: "Reading the page…",
  selection: "Reading the selected text…",
};

export const notFoundLabel = (kind: DraftSource["kind"]) => (kind === "page" || kind === "selection" ? "Not found on the page" : "Not found in the discussion");

// Nothing the model could support: a question is the least a proposal needs.
export const isEmptyDraft = (result: DraftResult) => !result.draft.question;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0 border-t border-border-subtle pt-4 first:border-t-0 first:pt-0">
    <dt><SectionLabel as="p">{label}</SectionLabel></dt>
    <dd className="m-0 mt-1.5 min-w-0 text-[0.9375rem] leading-6 text-text-primary wrap-anywhere">{children}</dd>
  </div>;
}

function Missing({ kind }: { kind: DraftSource["kind"] }) {
  return <p className="m-0 text-sm italic text-text-muted">{notFoundLabel(kind)}</p>;
}

function One({ value, sources, kind }: { value: CitedTextValue | null; sources: SourceView[]; kind: DraftSource["kind"] }) {
  return value ? <CitedText value={value} sources={sources} /> : <Missing kind={kind} />;
}

function Items({ items, sources, kind, label }: { items: CitedTextValue[]; sources: SourceView[]; kind: DraftSource["kind"]; label: string }) {
  if (!items.length) return <Missing kind={kind} />;
  return <ul aria-label={label} className="m-0 list-disc space-y-1.5 pl-5 marker:text-text-muted">
    {items.map((item, index) => <CitedText key={index} value={item} sources={sources} as="li" />)}
  </ul>;
}

function DraftBody({ sheet, result }: { sheet: DraftSheetState; result: DraftResult }) {
  const { draft, sources } = result;
  const kind = sheet.source.kind;
  return <>
    <p className="flex items-start gap-2.5 rounded-[10px] border-l-2 border-brand-link bg-surface-subtle px-3.5 py-2.5 text-sm leading-6 text-text-primary">
      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md bg-surface-active px-1.5 py-px font-mono text-[11px] font-medium tracking-[0.04em] text-text-secondary">
        <Sparkles size={11} aria-hidden="true" className="text-brand-link" />AI
      </span>
      <span className="min-w-0">{draftedLabel(result.sourceCount)}</span>
    </p>
    {isEmptyDraft(result) ? <p className="mt-4 text-sm leading-6 text-text-secondary">
      Commons couldn&apos;t find a decision to draft here yet. Propose one yourself, or draft again once the conversation has moved on.
    </p> : null}
    <dl className="mt-5 space-y-4">
      <Field label="Question"><One value={draft.question} sources={sources} kind={kind} /></Field>
      <Field label="Suggested type"><p className="m-0">{DECISION_TYPE_LABELS[draft.type]}</p></Field>
      <Field label="Proposed outcome"><One value={draft.outcome} sources={sources} kind={kind} /></Field>
      <Field label="Rationale"><One value={draft.rationale} sources={sources} kind={kind} /></Field>
      <Field label="Alternatives"><Items items={draft.alternatives} sources={sources} kind={kind} label="Alternatives" /></Field>
      <Field label="Follow-ups"><Items items={draft.followUps} sources={sources} kind={kind} label="Follow-ups" /></Field>
      <Field label="Open questions"><Items items={draft.openQuestions} sources={sources} kind={kind} label="Open questions" /></Field>
      <Field label="Disagreement">
        {draft.disagreement.length ? <ul aria-label="Disagreement" className="m-0 space-y-1.5 pl-0">
          {draft.disagreement.map((item, index) => <li key={index} className="list-none">
            <span className="font-medium">{item.who.text}</span>: <CitedText value={item.why} sources={sources} as="span" />
          </li>)}
        </ul> : <Missing kind={kind} />}
      </Field>
    </dl>
    <div className="mt-6"><SourceList sources={sources} /></div>
    <div className="mt-4"><AiFeedback usageId={result.usageId} feature="DRAFT" /></div>
  </>;
}

export function DraftSheet({ sheet, onRetry }: { sheet: DraftSheetState; onRetry: () => void }) {
  const router = useRouter();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const statusId = useId();
  const result = sheet.status === "ready" ? sheet.result : null;
  const usable = Boolean(result && result.target && !isEmptyDraft(result));

  useEffect(() => {
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (returnFocus?.isConnected) returnFocus.focus();
    };
  }, []);

  const use = () => {
    if (!result?.target) return;
    storeDraft(result.aiDraftToken, sheet.workspaceId, result);
    closeDraft();
    router.push(draftHref(sheet.workspaceId, result.target, result.aiDraftToken), { scroll: false });
  };

  return <DialogLayer>
    <div
      className={`${scrimClasses} z-50 flex justify-end`}
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeDraft(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); closeDraft(); return; }
        if (event.key !== "Tab" || !panelRef.current) return;
        const controls = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        const first = controls[0]; const last = controls[controls.length - 1];
        if (!first || !last) return;
        if (event.shiftKey ? document.activeElement === first || document.activeElement === panelRef.current : document.activeElement === last) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={statusId}
        tabIndex={-1}
        className="canopy-panel glass-sheet canopy-pop flex h-dvh w-full flex-col border-l text-text-primary outline-none sm:w-[min(42rem,100vw)] sm:shadow-float"
      >
        <header className="flex items-start justify-between gap-4 border-b border-border-subtle px-5 pb-4 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7">
          <div className="min-w-0">
            <SectionLabel as="p">Draft a decision</SectionLabel>
            <h2 id={titleId} className={`${dialogTitleClasses} mt-1`}>Draft from {sheet.source.kind === "discussion" ? "this discussion" : sheet.source.kind === "message" ? "this thread" : sheet.source.kind === "page" ? "this page" : "the selection"}</h2>
          </div>
          <button type="button" onClick={closeDraft} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-lg text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"><X size={18} aria-hidden="true" /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">
          <div id={statusId} role="status" aria-live="polite" className="empty:hidden">
            {sheet.status === "loading" ? <p className="m-0 flex items-center gap-2 text-sm text-text-secondary">
              <LoaderCircle size={16} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" />{READING[sheet.source.kind]}
            </p> : sheet.status === "ready" && result ? <span className="sr-only">Draft ready, {result.sources.length} {result.sources.length === 1 ? "source" : "sources"}.</span> : null}
          </div>
          {sheet.status === "loading" ? <div aria-hidden="true" className="mt-5 space-y-4">
            {[70, 40, 90, 60].map((width) => <div key={width} className="space-y-2">
              <div className="h-3 w-24 rounded bg-surface-active motion-safe:animate-pulse" />
              <div className="h-4 rounded bg-surface-active motion-safe:animate-pulse" style={{ width: `${width}%` }} />
            </div>)}
          </div> : null}
          {sheet.status === "error" ? <div className="space-y-3">
            <p role="alert" className="m-0 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-4 py-3 text-sm leading-6 text-danger">{sheet.error}</p>
            <Button variant="secondary" size="sm" onClick={onRetry} icon={<RotateCcw size={14} aria-hidden="true" />}>Try again</Button>
          </div> : null}
          {result ? <DraftBody sheet={sheet} result={result} /> : null}
        </div>

        <footer className="flex flex-col-reverse gap-2 border-t border-border-subtle px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-end sm:px-7">
          {result && !result.target && !isEmptyDraft(result) ? <p className="m-0 text-xs text-text-muted sm:mr-auto">This page isn&apos;t saved yet. Draft again in a moment to propose from it.</p> : null}
          <Button variant="ghost" onClick={closeDraft}>Discard</Button>
          <Button variant="primary" onClick={use} disabled={!usable}>Use this draft</Button>
        </footer>
      </div>
    </div>
  </DialogLayer>;
}
