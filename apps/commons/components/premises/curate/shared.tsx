"use client";

import { ExternalLink } from "lucide-react";
import { notFound } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { PremiseAnswer, PremiseImpact } from "@repo/validators/premise";

import { buttonClasses } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { CHECKS_LIVE } from "@/lib/premises/release";
import { answerText } from "@/lib/premises/words";
import { trpc } from "@/lib/trpc/api-client";

export function AnswerPill({ answer }: { answer: PremiseAnswer }) {
  return <StatusPill tone={answer === "HOLDS" ? "decided" : "attention"}>{answerText(answer)}</StatusPill>;
}

const newTab = { target: "_blank", rel: "noopener noreferrer" } as const;
const NewTab = () => <span className="sr-only"> (opens in a new tab)</span>;

export function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  // Only what a check or a file gave us, and never another kind of address.
  if (!href.startsWith("https://")) return <span>{children}</span>;
  return <a href={href} {...newTab} className="text-brand-link underline decoration-1 underline-offset-4 wrap-anywhere hover:decoration-2">{children}<NewTab /></a>;
}

export function SourceButton({ href, children }: { href: string; children: ReactNode }) {
  if (!href.startsWith("https://")) return null;
  return <a href={href} {...newTab} className={buttonClasses({ variant: "secondary" })}>{children}<ExternalLink size={15} aria-hidden="true" /><NewTab /></a>;
}

type Failure = { data?: { code?: string } | null; message: string } | null | undefined;

// The server's own words where they were written for the curator.
export function problemText(error: Failure, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "CONFLICT" || code === "PRECONDITION_FAILED" || code === "NOT_FOUND" || code === "FORBIDDEN") return error.message;
  return code === "TOO_MANY_REQUESTS" ? "That was a lot at once. Wait a minute and try again." : fallback;
}

// The right can go while the page is open: then it is the page that everyone else gets.
export function useGate(error: Failure): "two-step" | null {
  if (error?.data?.code === "NOT_FOUND") notFound();
  return error?.data?.code === "FORBIDDEN" ? "two-step" : null;
}

// After an action: this tab refetches at once, and the live notice reaches the others.
export function useRefreshCurator() {
  const utils = trpc.useUtils();
  return () => Promise.all([utils.premiseCurator.invalidate(), utils.home.needsYou.invalidate()]);
}

// Whether a moment is still to come, right without a refresh: it draws again as each one passes.
export function useIsAhead(moments: (Date | string | null)[]): (at: Date | string | null) => boolean {
  const [now, setNow] = useState(() => Date.now());
  const next = Math.min(...moments.map((at) => (at ? new Date(at).getTime() : 0)).filter((time) => time > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Math.max(next, Date.now())), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next]);
  return (at) => at !== null && new Date(at).getTime() > now;
}

export const clock = (at: Date | string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(at));
const count = (number: number, one: string) => `${number} ${one}${number === 1 ? "" : "s"}`;

// "What happens next" (FR-20): two counts, never names. Nothing speaks of
// reopening before it exists.
export function nextWords(impact: PremiseImpact, to: PremiseAnswer, checksLive = CHECKS_LIVE): string {
  if (!impact.decisions) return "No decision rests on this yet. Only the public answer will change. You can undo for 10 minutes.";
  const decisions = `${count(impact.decisions, "decision")} in ${count(impact.workspaces, "workspace")}`;
  return checksLive && to === "NO_LONGER"
    ? `The public answer changes now. ${decisions} will reopen in 10 minutes. You can undo until then.`
    : `The public answer changes now. ${decisions} ${impact.decisions === 1 ? "rests" : "rest"} on it. You can undo for 10 minutes.`;
}

export const fieldClasses = "mt-1.5 block min-h-11 w-full rounded-sm border border-control-border bg-surface px-3 py-2 text-sm text-text-primary";
