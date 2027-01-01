"use client";

import { ExternalLink } from "lucide-react";

import type { CheckDraftResult, CheckVerdictView, DecisionCheckChoice, SourceView } from "@repo/validators/intelligence";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { VERDICT_LABELS } from "@/lib/ai/labels";
import { interruptingVerdicts, replaceTarget } from "@/lib/intelligence/checks";

import { decisionName } from "./SimilarDecisions";

// The check dialog (H6 FRD, F7.2, FR-39), before a proposal or finalization
// is saved: each possible duplicate or contradiction with both decisions
// quoted, the reason (AI, plain text) and its citations, and the choices
// Link as conflicts with, Propose as a replacement (finalize only), Propose
// anyway and Cancel. Cancel saves nothing.

const shortDate = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(value));
const STATUS_WORDS = { PROPOSED: "Proposed", DECIDED: "Decided", SUPERSEDED: "Replaced" } as const;

// "Decided 3 Dec by Ada · 1 dissent"
export function candidateMeta(candidate: CheckVerdictView["candidate"]): string {
  const parts = [`${STATUS_WORDS[candidate.status]}${candidate.decidedAt ? ` ${shortDate(candidate.decidedAt)}` : ""}${candidate.owner ? ` by ${candidate.owner}` : ""}`];
  if (candidate.dissentCount) parts.push(`${candidate.dissentCount} ${candidate.dissentCount === 1 ? "dissent" : "dissents"}`);
  return parts.join(" · ");
}

const verb = (verdict: CheckVerdictView["verdict"]) => (verdict === "DUPLICATE" ? "duplicate" : "contradict");

export function checkDialogTitle(verdicts: CheckVerdictView[]): string {
  const [first] = verdicts;
  if (!first) return "Check before saving";
  if (verdicts.length === 1) return `This may ${verb(first.verdict)} ${first.candidate.number ? `Decision ${first.candidate.number}` : `“${first.candidate.question}”`}`;
  return verdicts.every((item) => item.verdict === "DUPLICATE") ? `This may duplicate ${verdicts.length} decisions` : `This may contradict ${verdicts.length} decisions`;
}

// Numbered citation links named "Source n: <title>" (NFR-5), built by Commons.
export function Citations({ cites, sources }: { cites: number[]; sources: SourceView[] }) {
  const shown = cites.map((n) => sources.find((source) => source.n === n)).filter((source): source is SourceView => Boolean(source));
  if (!shown.length) return null;
  return <span className="ml-1 inline-flex flex-wrap gap-1 align-baseline">
    {shown.map((source) => <a key={source.n} href={source.href} target="_blank" rel="noreferrer" aria-label={`Source ${source.n}: ${source.title}`} className="inline-grid min-h-6 min-w-6 place-items-center rounded-md border border-border-subtle bg-surface px-1 font-mono text-[11px] text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">{source.n}</a>)}
  </span>;
}

// The reason as the model wrote it: plain text, the AI label, a mint rule.
export function VerdictReason({ reason, children }: { reason: string; children?: React.ReactNode }) {
  return <p className="m-0 mt-2 border-l-2 border-live pl-3 text-sm leading-6 text-text-primary">
    <span className="mr-1.5 inline-flex rounded bg-surface-active px-1 py-px align-[1px] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-text-secondary">AI</span>
    <span className="wrap-anywhere">{reason}</span>{children}
  </p>;
}

function VerdictItem({ item, draft, sources }: { item: CheckVerdictView; draft: { question: string; outcome?: string }; sources: SourceView[] }) {
  const name = item.candidate.number ? `Decision ${item.candidate.number}` : "The other decision";
  return <li className="rounded-xl border border-border-subtle bg-surface px-4 py-3.5">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <StatusPill tone="attention">{VERDICT_LABELS[item.verdict]}</StatusPill>
      <span className="text-xs text-text-muted">{candidateMeta(item.candidate)}</span>
    </div>
    <p className="m-0 mt-2 text-sm font-medium text-text-primary wrap-anywhere">{decisionName(item.candidate)}</p>
    <dl className="mt-2 grid gap-1.5 text-sm leading-6 text-text-secondary">
      <div className="min-w-0"><dt className="inline font-medium text-text-primary">This proposal: </dt><dd className="inline wrap-anywhere">{draft.outcome?.trim() || draft.question}</dd></div>
      <div className="min-w-0"><dt className="inline font-medium text-text-primary">{name}: </dt><dd className="inline wrap-anywhere">{item.candidate.outcome || item.candidate.question}</dd></div>
    </dl>
    <VerdictReason reason={item.reason}><Citations cites={item.cites} sources={sources} /></VerdictReason>
    <a href={item.candidate.href} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-8 items-center gap-1.5 text-sm font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
      Open {item.candidate.number ? `Decision ${item.candidate.number}` : "decision"}<ExternalLink size={13} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
    </a>
  </li>;
}

export function CheckDialog({ mode, result, draft, onChoose, onCancel }: {
  mode: "propose" | "finalize";
  result: CheckDraftResult;
  draft: { question: string; outcome?: string };
  onChoose: (choice: DecisionCheckChoice) => void;
  onCancel: () => void;
}) {
  const verdicts = interruptingVerdicts(result.verdicts);
  const replaceable = mode === "finalize" ? replaceTarget(result.verdicts) : null;
  const act = mode === "propose" ? "propose" : "finalize";
  return <Modal
    title={checkDialogTitle(verdicts)}
    description={<>Commons checked this {mode === "propose" ? "proposal" : "decision"} against {result.candidates} {result.candidates === 1 ? "decision" : "decisions"}. AI can be wrong: open the other decision to compare.</>}
    onClose={onCancel}
    initialFocus="[data-check-first]"
  >
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {verdicts.map((item) => <VerdictItem key={item.candidate.id} item={item} draft={draft} sources={result.sources} />)}
    </ul>
    <div className="mt-5 flex flex-col gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:flex-wrap sm:justify-end">
      <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      <Button variant="secondary" onClick={() => onChoose("anyway")}>{mode === "propose" ? "Propose anyway" : "Finalize without linking"}</Button>
      {replaceable ? <Button variant="secondary" onClick={() => onChoose("replace")}>{`Finalize as a replacement for ${replaceable.candidate.number ? `Decision ${replaceable.candidate.number}` : "it"}`}</Button> : null}
      <Button variant="primary" data-check-first onClick={() => onChoose("link")}>{`Link as conflicts with and ${act}`}</Button>
    </div>
  </Modal>;
}
