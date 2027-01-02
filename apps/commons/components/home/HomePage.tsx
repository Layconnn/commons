"use client";

import Link from "next/link";
import { Check, Copy, Plus } from "lucide-react";
import { useState } from "react";

import { readRecent, type RecentEntry } from "@/components/command/commandItems";
import { ErrorState } from "@/components/common/StateNotice";
import { HomeHealthCard } from "@/components/decision-insights/HomeHealthCard";
import { FileCount } from "@/components/files/FileCount";
import { NeedList, type NeedItem } from "@/components/home/NeedItems";
import { ReliedOn } from "@/components/home/ReliedOn";
import { sectionTitle, sideTitle, textAction, waiting } from "@/components/home/styles";
import { WorkspaceActivity } from "@/components/home/WorkspaceActivity";
import { CatchUpCards } from "@/components/intelligence/catch-up/CatchUpCards";
import { FindingsNeed } from "@/components/premises/curate/FindingsNeed";
import { TopBarActions } from "@/components/shell/TopBarActions";
import { Button } from "@/components/ui/Button";
import { DeliveryChip } from "@/components/work/delivery/DeliveryChip";
import { useAuth } from "@/hooks/useAuth";
import { useDismissNeeds, useNeedsYou, useRecentDecisions, useWorkspacePulse } from "@/hooks/useHome";
import { useUiStore } from "@/stores/ui.store";

const DAY_MS = 24 * 60 * 60 * 1000;

type RecentDecision = {
  decisionId: string;
  workspace: { id: string; name: string };
  question: string;
  action: "FINALIZED" | "SUPERSEDED";
  actor: string;
  at: Date | string;
  replacement: { id: string; question: string } | null;
  files?: number;
  outcome?: string | null;
};

export function greeting(hour: number) {
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const word = (count: number) => WORDS[count] ?? String(count);

// The plain sentence under the greeting. `due`: decisions whose day to look
// again has come, which lead the list.
export function briefingLine({ needs, due, decided }: { needs: number; due: number; decided: number | undefined }) {
  const others = needs - due;
  const parts: string[] = [];
  if (!needs) parts.push("Nothing needs you right now.");
  if (due) parts.push(`${word(due)} decision${due === 1 ? " is" : "s are"} due another look.`);
  if (others) parts.push(`${word(others)} ${due ? "other " : ""}thing${others === 1 ? " needs" : "s need"} you.`);
  if (decided) parts.push(`${word(decided)} decision${decided === 1 ? " was" : "s were"} made this week.`);
  return parts.join(" ");
}

function NeedsYou({ now }: { now: number }) {
  const [showAll, setShowAll] = useState(false);
  const needs = useNeedsYou(showAll);
  const { dismiss, dismissAll } = useDismissNeeds();
  const items: NeedItem[] = needs.data?.items ?? [];
  const total = needs.data?.total ?? 0;
  const found = needs.data?.premiseFindings?.length ?? 0;
  const done = (item: NeedItem) => { if (item.notificationId) dismiss.mutate({ notificationIds: [item.notificationId] }); };

  return <section aria-labelledby="needs-you-heading" className="min-w-0">
    {/* The sentence under the greeting shows the count. */}
    <h2 id="needs-you-heading" className="sr-only">Needs you{needs.data ? ` · ${total + found}` : ""}</h2>
    {items.some((item) => item.notificationId) ? <TopBarActions>
      <button type="button" className={`${textAction} max-sm:mr-3 sm:ml-3`} disabled={dismissAll.isPending} onClick={() => dismissAll.mutate()}>{dismissAll.isPending ? "Marking..." : "Mark all done"}</button>
    </TopBarActions> : null}

    {needs.isLoading ? <div role="status" aria-label="Loading what needs you">
      {[1, 2, 3].map((row) => <span key={row} aria-hidden="true" className="block border-b border-border py-7">
        <span className={`${waiting} h-5 w-52 max-w-full`} /><span className={`${waiting} mt-2.5 h-7 w-[28rem] max-w-full`} /><span className={`${waiting} mt-3 h-5 w-80 max-w-full`} />
      </span>)}
    </div> : null}
    {needs.error ? <ErrorState title="Could not load what needs you" description="Please try again in a moment." onRetry={() => void needs.refetch()} retrying={needs.isFetching} /> : null}

    <FindingsNeed findings={needs.data?.premiseFindings} />
    {needs.data ? <NeedList
      items={items} now={now} onDone={done} doneDisabled={dismiss.isPending} band
      empty={found ? null : <div className="border-y border-border py-7">
        <p className="type-section-title m-0">You&apos;re all caught up</p>
        <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">Reviews, mentions, replies to your discussions and proposals waiting for a decision will appear here.</p>
      </div>}
    /> : null}
    {needs.data && total > items.length ? <button type="button" className={`${textAction} mt-4`} onClick={() => setShowAll(true)}>Show all {total}</button> : null}
  </section>;
}

// "Pick up where you left off": places opened from the palette, kept in this
// browser. Home renders only in the browser, after sign-in, so storage can be
// read while the component starts.
function kindOf(href: string) {
  if (/\/discussions\/[^/]+/.test(href)) return "Discussion";
  if (/\/decisions\/[^/]+/.test(href)) return "Decision";
  return "Page";
}

function PickUp() {
  const [recent] = useState<RecentEntry[]>(() => {
    try { return typeof window === "undefined" ? [] : readRecent(window.localStorage); } catch { return []; }
  });
  if (!recent.length) return null;
  return <section aria-labelledby="pick-up-heading" className="@container min-w-0 pt-12">
    <h2 id="pick-up-heading" className={sectionTitle}>Pick up where you left off</h2>
    <ul className="canopy-stagger m-0 mt-4 grid list-none gap-x-12 p-0 @2xl:grid-cols-2">
      {recent.slice(0, 6).map((entry) => <li key={entry.href} className="min-w-0 border-t border-border">
        <Link href={entry.href} className="canopy-row flex h-full min-h-16 flex-col justify-center py-3 hover:bg-surface-hover">
          <span className="block wrap-anywhere font-medium text-text-primary">{entry.label}</span>
          <span className="block text-sm text-text-secondary">{kindOf(entry.href)}{entry.hint ? ` in ${entry.hint}` : ""}</span>
        </Link>
      </li>)}
    </ul>
  </section>;
}

const weekday = (value: Date | string) => new Intl.DateTimeFormat("en", { weekday: "long" }).format(new Date(value));

function dayName(value: Date | string, now: number) {
  const age = Math.max(0, Math.floor((now - new Date(value).getTime()) / DAY_MS));
  return age === 0 ? "today" : age === 1 ? "yesterday" : `on ${weekday(value)}`;
}

// What was decided or replaced this week, in every workspace.
function ThisWeek({ now }: { now: number }) {
  const recent = useRecentDecisions();
  const decisions: RecentDecision[] = recent.data?.decisions ?? [];
  const link = "underline-offset-4 decoration-1 hover:underline";
  return <section aria-labelledby="decided-heading" className="min-w-0">
    <h2 id="decided-heading" className={sideTitle}>Decided this week</h2>
    {recent.isLoading ? <div role="status" aria-label="Loading decisions" className="mt-3">{[1, 2].map((row) => <span key={row} aria-hidden="true" className="block border-t border-border py-3"><span className={`${waiting} h-5 w-full`} /><span className={`${waiting} mt-2 h-4 w-2/3`} /></span>)}</div> : null}
    {recent.error ? <div className="mt-3"><ErrorState title="Could not load decisions" onRetry={() => void recent.refetch()} retrying={recent.isFetching} /></div> : null}
    {recent.data && !decisions.length ? <p className="m-0 mt-3 border-t border-border pt-3 text-text-secondary">No decisions this week. Finalized and replaced decisions from all your workspaces appear here.</p> : null}
    {decisions.length ? <ol aria-label="Decided this week" className="m-0 mt-3 list-none p-0">
      {decisions.map((decision) => {
        const replaced = decision.action === "SUPERSEDED";
        const href = `/workspace/${decision.workspace.id}/decisions/${decision.decisionId}`;
        return <li key={decision.decisionId} className="min-w-0 border-t border-border py-3">
          <p className="m-0 wrap-anywhere">
            {replaced && decision.replacement ? <>
              <Link href={`/workspace/${decision.workspace.id}/decisions/${decision.replacement.id}`} className={link}>{decision.replacement.question}</Link>
              <span className="text-text-secondary"> replaces <Link href={href} className={link}>{decision.question}</Link></span>
            </> : <Link href={href} className={link}>{decision.question}</Link>}
          </p>
          {!replaced && decision.outcome ? <p className="m-0 mt-0.5 wrap-anywhere text-sm text-text-secondary">{decision.outcome}</p> : null}
          <p className="m-0 mt-0.5 text-sm text-text-secondary">{replaced ? "Replaced" : "Decided"} <time dateTime={new Date(decision.at).toISOString()}>{dayName(decision.at, now)}</time> by {decision.actor} in {decision.workspace.name}{decision.files ? <> · <FileCount count={decision.files} /></> : null}</p>
          {/* H5 slots (decided this week): work rows replace their own placeholder with one line. */}
          {/* From several workspaces: each chip asks for its own decision, and the batched link sends them as one request. */}
          {replaced ? null : <DeliveryChip workspaceId={decision.workspace.id} decisionId={decision.decisionId} className="mt-1.5" />}
          {/* /H5 slots */}
        </li>;
      })}
    </ol> : null}
  </section>;
}

// First run (FR-14): a member with no workspace creates one or shares their
// username so a teammate can add them. Home switches to the full layout as
// soon as the pulse lists a workspace.
function FirstRun({ username }: { username: string }) {
  const openCreate = useUiStore((state) => state.setCreateWorkspaceOpen);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const copyUsername = async () => {
    try { await navigator.clipboard.writeText(username); setCopy("copied"); } catch { setCopy("failed"); }
  };
  return <section aria-labelledby="first-run-heading" className="min-w-0 pt-10">
    <h2 id="first-run-heading" className={sectionTitle}>Start with a workspace</h2>
    <p className="m-0 mt-2 max-w-[68ch] text-text-secondary">A workspace holds your team&apos;s discussions and the decisions they lead to. Once you&apos;re in one, this page shows what needs you, what was decided and how each workspace is doing.</p>
    <ol className="canopy-stagger m-0 mt-8 grid list-none gap-x-12 p-0 min-[1100px]:grid-cols-2">
      <li className="min-w-0 border-t border-border py-7">
        <h3 className="type-card-title m-0"><span aria-hidden="true">1. </span>Create one for your team</h3>
        <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">Name it after the team or project. You can add people by their username straight after.</p>
        <Button variant="primary" className="mt-5 min-h-11" onClick={() => openCreate(true)} icon={<Plus size={16} aria-hidden="true" />}>Create a workspace</Button>
      </li>
      <li className="min-w-0 border-t border-border py-7">
        <h3 className="type-card-title m-0"><span aria-hidden="true">2. </span>Or join your team&apos;s workspace</h3>
        <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">Ask a teammate who already uses Commons to add you from their workspace&apos;s Members page, or to send you an invite link. To be added by name, they&apos;ll need your username:</p>
        <div className="mt-5 flex min-w-0 flex-wrap items-center gap-2.5">
          <code className="type-code flex min-h-11 min-w-0 items-center rounded-sm border border-border bg-surface px-3.5 text-text-primary wrap-anywhere">{username}</code>
          <Button variant="secondary" className="min-h-11" onClick={() => void copyUsername()} icon={copy === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}>Copy username</Button>
          <span role="status" className="text-sm text-text-secondary">{copy === "copied" ? "Copied" : copy === "failed" ? "Could not copy. Select the username instead." : ""}</span>
        </div>
      </li>
    </ol>
  </section>;
}

// Home (arch redesign FRD, FR-25): the greeting and one sentence, then what
// needs the member, with enough on each row to act. Beside it, what their
// decisions rest on, the week, health and each workspace.
export function HomePage() {
  const { user } = useAuth();
  const [now] = useState(() => new Date());
  const firstName = (user?.name?.trim() || user?.username || "").split(/\s+/)[0];
  const openCreate = useUiStore((state) => state.setCreateWorkspaceOpen);
  const pulse = useWorkspacePulse();
  const needs = useNeedsYou(false);
  const recent = useRecentDecisions();
  const firstRun = Boolean(pulse.data && !pulse.data.workspaces.length);
  const date = new Intl.DateTimeFormat("en", { weekday: "long", day: "numeric", month: "long" }).format(now);
  const findings = needs.data?.premiseFindings;
  const line = needs.data && !firstRun ? briefingLine({
    needs: needs.data.total + (findings?.length ?? 0),
    // Only when every item is here to be counted.
    due: needs.data.total === needs.data.items.length ? needs.data.items.filter((item) => item.kind === "REVISIT").length : 0,
    decided: recent.data?.decisions.filter((decision) => decision.action === "FINALIZED").length,
  }) : null;

  return <div className="min-w-0 pt-2">
    {firstRun ? null : <TopBarActions>
      <button type="button" className={`${textAction} max-sm:mr-3 sm:ml-3`} onClick={() => openCreate(true)}>New workspace</button>
    </TopBarActions>}
    <header className="canopy-rise">
      <p className="m-0 text-sm text-text-secondary" suppressHydrationWarning>{date}</p>
      <h1 className="type-canopy-title m-0 mt-1.5 text-[2.125rem] wrap-anywhere sm:text-[2.875rem]" suppressHydrationWarning>{greeting(now.getHours())}{firstName ? `, ${firstName}` : ""}</h1>
      {firstRun ? null : <p className="m-0 mt-3 min-h-[1.5em] max-w-[72ch] text-[1.1875rem] text-text-secondary">{line}</p>}
    </header>
    {/* A curator may have no workspace. */}
    {firstRun ? <><div className="mt-7 empty:hidden"><FindingsNeed findings={findings} /></div><FirstRun username={user?.username ?? ""} /></> : <div className="grid min-w-0 gap-x-12 gap-y-12 pt-9 min-[1100px]:grid-cols-[minmax(0,1fr)_21.625rem] min-[1100px]:items-start min-[1800px]:grid-cols-[minmax(0,1fr)_44rem]">
      <div className="min-w-0">
        <NeedsYou now={now.getTime()} />
        {/* H6 slots (Home top): intelligence rows fill their own component's body. */}
        <CatchUpCards />
        {/* /H6 slots */}
        <PickUp />
      </div>
      {/* Side sections: one column, two where there is room for them. */}
      <aside aria-label="At a glance" className="canopy-rise min-w-0 border-border *:mb-9 *:break-inside-avoid max-[1099px]:gap-12 sm:max-[1099px]:columns-2 min-[1100px]:border-l min-[1100px]:pl-10 min-[1800px]:columns-2 min-[1800px]:gap-12">
        <ReliedOn />
        <ThisWeek now={now.getTime()} />
        {/* H2 sections (Home): signature depth rows replace their own placeholder with one line. */}
        <HomeHealthCard />
        {/* /H2 sections */}
        <section aria-labelledby="workspace-activity-heading" className="min-w-0">
          <h2 id="workspace-activity-heading" className={`${sideTitle} mb-3`}>Workspaces, last 7 days</h2>
          <WorkspaceActivity />
        </section>
      </aside>
    </div>}
  </div>;
}
