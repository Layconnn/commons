"use client";

import { ChartColumnBig, Check, GitPullRequestArrow, Lock } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { PollOptionView } from "@repo/validators/poll";
import { Button, ButtonLink } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { usePoll, usePollActions } from "@/hooks/usePoll";
import { votesLabel } from "@/lib/poll/results";
import { ConvertPollDialog } from "./ConvertPollDialog";

// A poll in a message or a reply (FRD F10, FR-36 to FR-39): voting, results
// as text and bars, voters, close and convert. Results refresh live through
// the poll.changed rule (poll.get by pollId); at its closing time the card
// refetches so it reads closed on time.
export type PollCardProps = {
  workspaceId: string;
  pollId: string;
  // A discussion reply already shows the question as its text (FR-40).
  showQuestion?: boolean;
  // A poll in a private channel, direct or group message: converting warns
  // that the decision is visible to the whole workspace.
  privateSource?: boolean;
};

const MAX_TIMER_MS = 2_147_483_647;

// "Ada, Sam and 3 others" (FRD, States and copy).
export function votersText(voters: Array<{ label: string }>): string {
  const names = voters.map((voter) => voter.label);
  if (names.length <= 3) return names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
}

// "Closes in 3 hours", "Closes tomorrow"; null when it has no closing time.
export function closesText(closesAt: Date | string | null, now = new Date()): string | null {
  if (!closesAt) return null;
  const ms = new Date(closesAt).getTime() - now.getTime();
  if (ms <= 0) return "Closing now";
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `Closes ${format.format(Math.max(1, minutes), "minute")}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Closes ${format.format(hours, "hour")}`;
  return `Closes ${format.format(Math.round(hours / 24), "day")}`;
}

const absolute = (value: Date | string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));

function OptionResult({ option, id, anonymous }: { option: PollOptionView; id: string; anonymous: boolean }) {
  return <span className="mt-1 block min-w-0">
    <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-surface-active">
      <span className={`block h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none ${option.mine ? "bg-brand-action" : "bg-brand-link"}`} style={{ width: `${option.percent}%` }} />
    </span>
    <span id={id} className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-text-muted">
      <span className="font-medium tabular-nums text-text-secondary">{votesLabel(option.votes)} · {option.percent}%</span>
      {option.mine ? <span className="inline-flex items-center gap-1 font-medium text-brand-link"><Check size={12} aria-hidden="true" />Your vote</span> : null}
      {!anonymous && option.voters.length ? <span className="min-w-0 wrap-anywhere">{votersText(option.voters)}</span> : null}
    </span>
  </span>;
}

export function PollCard({ workspaceId, pollId, showQuestion = true, privateSource = false }: PollCardProps) {
  const id = useId();
  const poll = usePoll(workspaceId, pollId);
  const { vote, close } = usePollActions(workspaceId, pollId);
  const [converting, setConverting] = useState(false);
  const convertButton = useRef<HTMLButtonElement>(null);
  const data = poll.data;
  const closesAt = data?.closedAt ? null : data?.closesAt ?? null;
  const refetch = poll.refetch;

  // Read closed at the closing time without waiting for a notice (FR-38).
  useEffect(() => {
    if (!closesAt) return;
    const wait = new Date(closesAt).getTime() - Date.now() + 1000;
    if (wait > MAX_TIMER_MS) return;
    const timer = setTimeout(() => void refetch(), Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [closesAt, refetch]);

  if (!data) {
    if (poll.error) {
      const gone = poll.error.data?.code === "NOT_FOUND";
      return <p className="mt-2 rounded-xl border border-border-subtle bg-surface-subtle px-3.5 py-3 text-sm text-text-muted">
        {gone ? "This poll is no longer available." : "The poll could not be loaded."}
        {gone ? null : <button type="button" onClick={() => void poll.refetch()} className="ml-2 font-semibold text-brand-link underline focus-visible:outline-2 focus-visible:outline-focus-ring">Try again</button>}
      </p>;
    }
    return <div role="status" aria-label="Loading poll" className="mt-2 w-full max-w-[36rem] space-y-2 rounded-xl border border-border-subtle bg-surface p-4">
      <span className="block h-3 w-24 animate-pulse rounded-sm bg-surface-active motion-reduce:animate-none" />
      <span className="block h-9 animate-pulse rounded-lg bg-surface-subtle motion-reduce:animate-none" />
      <span className="block h-9 animate-pulse rounded-lg bg-surface-subtle motion-reduce:animate-none" />
    </div>;
  }

  const closed = Boolean(data.closedAt);
  const questionId = `${id}-question`;
  const pending = vote.isPending ? vote.variables?.optionIds ?? null : null;
  const chosen = (option: PollOptionView) => (pending ? pending.includes(option.id) : option.mine);
  const myChoices = data.options.filter((option) => option.mine).map((option) => option.id);
  const submit = (optionIds: string[]) => vote.mutate({ workspaceId, pollId, optionIds });
  const toggle = (option: PollOptionView) => {
    if (!data.multiple) return submit([option.id]);
    const current = pending ?? myChoices;
    submit(current.includes(option.id) ? current.filter((value) => value !== option.id) : [...current, option.id]);
  };
  const discussionHref = data.discussionId ? `/workspace/${workspaceId}/discussions/${data.discussionId}?fromPoll=${data.id}#decision-proposal` : null;
  const actionError = vote.error ?? close.error;
  const status = data.convertedTo ? "Converted to a decision" : closed ? "Closed" : closesText(closesAt);

  return <section aria-labelledby={questionId} className="mt-2 w-full max-w-[36rem] min-w-0 rounded-xl border border-border-subtle bg-surface p-3.5 shadow-card sm:p-4">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted"><ChartColumnBig size={13} aria-hidden="true" />Poll</span>
      {data.multiple ? <StatusPill tone="neutral">Multiple choice</StatusPill> : null}
      {data.anonymous ? <StatusPill tone="neutral"><Lock size={11} aria-hidden="true" />Anonymous</StatusPill> : null}
      {data.convertedTo ? <StatusPill tone="decided">Converted</StatusPill> : closed ? <StatusPill tone="replaced">Closed</StatusPill> : <StatusPill tone="proposal">Open</StatusPill>}
    </div>
    <h3 id={questionId} className={showQuestion ? "mt-2 wrap-anywhere text-[0.9375rem] font-semibold leading-snug text-text-primary" : "sr-only"}>{showQuestion ? data.question : `Poll: ${data.question}`}</h3>

    {data.can.vote ? <fieldset className="mt-3 min-w-0" disabled={vote.isPending}>
      <legend className="sr-only">{data.multiple ? "Choose one or more options" : "Choose one option"}</legend>
      <ul className="space-y-2">
        {data.options.map((option) => {
          const resultId = `${id}-option-${option.position}`;
          const selected = chosen(option);
          return <li key={option.id}>
            <label className={`block cursor-pointer rounded-lg border px-3 py-2 transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-focus-ring ${selected ? "border-brand-link bg-surface-subtle" : "border-border-subtle hover:border-text-muted hover:bg-surface-hover"}`}>
              <span className="flex min-w-0 items-center gap-2.5">
                {/* Named by the option alone; the result is its description. */}
                <input type={data.multiple ? "checkbox" : "radio"} name={`${id}-choice`} checked={selected} onChange={() => toggle(option)} aria-labelledby={`${resultId}-label`} aria-describedby={resultId} className="size-4 shrink-0 accent-[var(--color-brand-action)]" />
                <span id={`${resultId}-label`} className="min-w-0 flex-1 wrap-anywhere text-sm text-text-primary">{option.label}</span>
              </span>
              <OptionResult option={option} id={resultId} anonymous={data.anonymous} />
            </label>
          </li>;
        })}
      </ul>
    </fieldset> : <ul aria-label="Results" className="mt-3 space-y-2.5">
      {data.options.map((option) => <li key={option.id} className="rounded-lg border border-border-subtle px-3 py-2">
        <span className="block wrap-anywhere text-sm text-text-primary">{option.label}</span>
        <OptionResult option={option} id={`${id}-option-${option.position}`} anonymous={data.anonymous} />
      </li>)}
    </ul>}

    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border-subtle pt-3">
      <p className="min-w-0 text-xs text-text-muted">
        <span className="tabular-nums">{data.voterCount} {data.voterCount === 1 ? "voter" : "voters"}</span>
        {status ? <> · {closesAt && !closed ? <time dateTime={new Date(closesAt).toISOString()} title={absolute(closesAt)}>{status}</time> : status}</> : null}
        {closed && !data.convertedTo ? <> · {data.closedByLabel ? `closed by ${data.closedByLabel}` : "closed at its time"}</> : null}
        {data.can.vote && !data.multiple && myChoices.length ? <> · <button type="button" onClick={() => submit([])} disabled={vote.isPending} className="font-medium text-brand-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">Remove my vote</button></> : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {data.convertedTo ? <Link href={`/workspace/${workspaceId}/decisions/${data.convertedTo.id}`} className="inline-flex min-h-9 min-w-0 items-center gap-1.5 text-sm font-semibold text-brand-link hover:text-brand-link-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
          <GitPullRequestArrow size={14} aria-hidden="true" /><span className="sr-only">Converted to a decision: </span><span className="max-w-[16rem] truncate">{data.convertedTo.question}</span>
        </Link> : null}
        {data.can.close ? <Button size="sm" variant="ghost" onClick={() => close.mutate({ workspaceId, pollId })} disabled={close.isPending}>{close.isPending ? "Closing..." : "Close poll"}</Button> : null}
        {data.can.convert ? discussionHref
          ? <ButtonLink size="sm" href={discussionHref} scroll={false} icon={<GitPullRequestArrow size={14} aria-hidden="true" />}>Convert to decision</ButtonLink>
          : <Button ref={convertButton} size="sm" onClick={() => setConverting(true)} aria-haspopup="dialog" icon={<GitPullRequestArrow size={14} aria-hidden="true" />}>Convert to decision</Button> : null}
      </div>
    </div>
    {actionError ? <p role="alert" className="mt-2 text-sm text-danger">{actionError.data?.code === "CONFLICT" || actionError.data?.code === "FORBIDDEN" ? actionError.message : "That didn't go through. Please try again."}</p> : null}
    {converting ? createPortal(<ConvertPollDialog workspaceId={workspaceId} pollId={pollId} privateSource={privateSource} returnFocus={convertButton} onClose={() => setConverting(false)} />, document.body) : null}
  </section>;
}
