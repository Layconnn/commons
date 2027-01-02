"use client";

import Link from "next/link";
import { ArrowUpRight, Plus, UsersRound } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";

import type { AppRouter } from "@/server/api/root";
import { ErrorState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { useDecisionRows } from "@/components/decision/useDecisionRows";
import { DiscussionTable } from "@/components/discussion/DiscussionTable";
import { useDiscussionList } from "@/hooks/useDiscussion";
import { RecentActivity } from "@/components/activity/RecentActivity";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { useWorkspaceMembers } from "@/hooks/useWorkspaceMembers";
import { resolveUserIdentity } from "@/lib/user-identity";
import { timeAgo } from "@/components/activity/RecentActivity";
import { dailySummary, type PulseCard } from "@/components/home/WorkspaceActivity";
import { textAction } from "@/components/home/styles";
import { TopBarActions } from "@/components/shell/TopBarActions";
import { ButtonLink } from "@/components/ui/Button";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { PageIntro } from "@/components/ui/PageIntro";
import { ContextPanel } from "@/components/ui/Canopy";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { useAuth } from "@/hooks/useAuth";
import { useDecisionList } from "@/hooks/useDecision";
import { useWorkspacePulse } from "@/hooks/useHome";

function dateLabel(value: Date | string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

function countLabel(
  count: number,
  hasMore: boolean,
  singular: string,
  plural: string,
) {
  return `${count}${hasMore ? "+" : ""} ${count === 1 && !hasMore ? singular : plural}`;
}

function WorkspaceHomeSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full max-w-none"
    >
      <span className="sr-only">Loading workspace home...</span>
      <div aria-hidden="true" className="border-b border-border-subtle pb-8">
        <div className="h-3 w-28 animate-pulse rounded-sm bg-surface-active" />
        <div className="mt-5 h-10 w-[min(28rem,80%)] animate-pulse rounded-sm bg-surface-active" />
        <div className="mt-4 h-4 w-[min(34rem,95%)] animate-pulse rounded-sm bg-surface-subtle" />
        <div className="mt-7 h-11 w-40 animate-pulse rounded-sm bg-surface-active" />
      </div>
      <div
        aria-hidden="true"
        className="mt-9 grid gap-10 xl:grid-cols-[minmax(0,1fr)_18rem]"
      >
        <div>
          <div className="h-7 w-48 animate-pulse rounded-sm bg-surface-active" />
          <div className="mt-5 border-t border-border-subtle">
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="flex items-center gap-4 border-b border-border-subtle py-5"
              >
                <div className="size-9 shrink-0 animate-pulse rounded-full bg-surface-active" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-3/4 animate-pulse rounded-sm bg-surface-active" />
                  <div className="h-3 w-1/2 animate-pulse rounded-sm bg-surface-subtle" />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="hidden space-y-3 xl:block">
          <div className="h-5 w-28 animate-pulse rounded-sm bg-surface-active" />
          <div className="h-3 w-full animate-pulse rounded-sm bg-surface-subtle" />
          <div className="h-3 w-4/5 animate-pulse rounded-sm bg-surface-subtle" />
        </div>
      </div>
    </div>
  );
}

// This workspace's last seven days from the pulse Home already loads
// (dashboard redesign, #174): five figures and a bar per day.
function ThisWeek({ card }: { card: PulseCard }) {
  const max = Math.max(1, ...card.daily);
  const figures: Array<[string, number]> = [
    ["Decided", card.decisionsFinalized],
    ["Open proposals", card.openProposals],
    // Signature depth (FR-8): questions waiting for an answer.
    ["Open questions", card.openQuestions],
    ["Discussions", card.discussionsStarted],
    ["Replies", card.replies],
    ["People active", card.activePeople],
  ];
  return <section aria-labelledby="week-heading" className="canopy-rise min-w-0">
    <h2 id="week-heading" className="type-section-title m-0">This week</h2>
    <div className="mt-5 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
      <dl className="m-0 grid grid-cols-2 gap-x-10 gap-y-5 min-[500px]:grid-cols-3 min-[1280px]:flex min-[1280px]:flex-wrap">
        {figures.map(([label, value]) => <div key={label}>
          <dt className="text-sm text-text-secondary">{label}</dt>
          <dd className="m-0 mt-1.5 font-serif text-[1.875rem] leading-none tabular-nums text-text-primary">{value}</dd>
        </div>)}
      </dl>
      {card.daily.some((events) => events > 0) ? <figure className="min-w-0">
        <div aria-hidden="true" className="flex h-12 items-end gap-1">
          {card.daily.map((events, index) => <span key={index} className={`w-3 ${index === card.daily.length - 1 && events ? "bg-live" : events ? "bg-text-muted" : "bg-border"}`} style={{ height: events ? `${Math.max(12, Math.round((events / max) * 100))}%` : "2px" }} />)}
        </div>
        <figcaption className="sr-only">Activity per day over the last seven days. {dailySummary(card.daily)}.</figcaption>
      </figure> : null}
    </div>
  </section>;
}

type DecisionItem = inferRouterOutputs<AppRouter>["decision"]["listByWorkspace"]["items"][number];

function LatestDecisions({ workspaceId }: { workspaceId: string }) {
  const decisions = useDecisionList(workspaceId);
  const { actions, dialogs } = useDecisionRows(workspaceId);
  const items: DecisionItem[] = (decisions.data?.pages.flatMap((page) => page.items) ?? []).slice(0, 4);
  if (decisions.error || (decisions.data && !items.length)) return null;
  return <section aria-labelledby="latest-decisions-heading" className="min-w-0">
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
      <h2 id="latest-decisions-heading" className="type-section-title m-0">Latest decisions</h2>
      <Link href={`/workspace/${workspaceId}/decisions`} className={`${textAction} text-sm`}>All decisions</Link>
    </div>
    {decisions.isLoading && !decisions.data ? <div role="status" aria-label="Loading decisions" className="grid gap-3">{[1, 2].map((row) => <span key={row} aria-hidden="true" className="block h-16 animate-pulse rounded-sm bg-surface-active" />)}</div> : null}
    {items.length ? <DataTable
      label="Latest decisions"
      rows={items}
      rowKey={(decision) => decision.id}
      rowName={(decision) => decision.question}
      columns={[
        { key: "question", header: "Decision", cell: (decision) => <RowTitle>
          <RowLink href={`/workspace/${workspaceId}/decisions/${decision.id}`} className={decision.status === "SUPERSEDED" ? "text-text-secondary line-through decoration-text-muted/60" : ""}>{decision.question}</RowLink>
        </RowTitle> },
        { key: "status", header: "Status", width: "w-24 @min-[30rem]:w-28", cell: (decision) => <DecisionStatus status={decision.status} /> },
        { key: "by", header: "Proposed by", width: "w-32", from: "lg", cell: (decision) => decision.createdByLabel },
        { key: "updated", header: "Updated", width: "w-32", from: "lg", cell: (decision) => timeAgo(decision.updatedAt) },
      ]}
      button={(decision) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: `/workspace/${workspaceId}/decisions/${decision.id}` })}
      actions={(decision) => actions(decision)}
    /> : null}
    {dialogs}
  </section>;
}

export function WorkspaceHome({ workspaceId }: { workspaceId: string }) {
  const { user } = useAuth();
  const workspace = useWorkspaceDetail(workspaceId);
  const discussions = useDiscussionList(workspaceId);
  const role = workspace.data?.viewerRole;
  const canViewMembers = role === "OWNER" || role === "ADMIN";
  const { members } = useWorkspaceMembers(workspaceId, canViewMembers);
  const pulse = useWorkspacePulse();
  const week: PulseCard | undefined = pulse.data?.workspaces.find((card: PulseCard) => card.id === workspaceId);
  const workspaceDenied =
    workspace.error?.data?.code === "FORBIDDEN" ||
    workspace.error?.data?.code === "UNAUTHORIZED";
  const workspaceMissing = workspace.error?.data?.code === "NOT_FOUND";

  if (!workspace.data && workspace.isLoading && !workspaceDenied)
    return <WorkspaceHomeSkeleton />;
  if (workspaceDenied || workspaceMissing || !workspace.data) {
    return (
      <div className="max-w-2xl space-y-5 py-8">
        <ErrorState
          title={
            workspaceDenied
              ? "Workspace access restricted"
              : workspaceMissing
                ? "Workspace not found"
                : "Could not load workspace"
          }
          description={
            workspaceDenied
              ? "You may no longer have access to this workspace."
              : workspaceMissing
                ? "This workspace may have been removed."
                : "Please try again in a moment."
          }
        />
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {!workspaceDenied && !workspaceMissing ? (
            <button
              type="button"
              onClick={() => void workspace.refetch()}
              className="font-semibold text-brand-link hover:text-brand-link-hover"
            >
              Try again
            </button>
          ) : null}
          <Link
            href="/workspace"
            className="font-semibold text-brand-link hover:text-brand-link-hover"
          >
            All workspaces
          </Link>
        </div>
      </div>
    );
  }

  const discussionDenied =
    discussions.error?.data?.code === "FORBIDDEN" ||
    discussions.error?.data?.code === "UNAUTHORIZED";
  const memberDenied =
    members.error?.data?.code === "FORBIDDEN" ||
    members.error?.data?.code === "UNAUTHORIZED";
  const discussionItems = discussionDenied
    ? []
    : (discussions.data?.pages.flatMap((page) => page.items) ?? []);
  const memberItems = members.error
    ? []
    : (members.data?.pages.flatMap((page) => page.items) ?? []);
  const recent = discussionItems.slice(0, 6);
  const discussionsHref = `/workspace/${workspaceId}/discussions`;
  const membersHref = `/workspace/${workspaceId}/members`;

  const roleLabel = role ? role.charAt(0) + role.slice(1).toLowerCase() : null;
  return (
    <div className="min-w-0">
      <TopBarActions>
        <ButtonLink href={discussionsHref} variant="ghost">Browse discussions</ButtonLink>
        <ButtonLink href={`${discussionsHref}#new-discussion`} variant="primary" icon={<Plus size={15} aria-hidden="true" />}>Start a discussion</ButtonLink>
      </TopBarActions>
      <div className="flex min-w-0 flex-col gap-8 min-[1100px]:flex-row min-[1100px]:items-start min-[1100px]:gap-0">
        <div className="min-w-0 flex-1 space-y-14 min-[1100px]:pr-12">
          <PageIntro
            eyebrow={`Workspace · /${workspace.data.slug}`}
            title={workspace.data.name}
            meta={<div className={metaLine}>
              {roleLabel ? <span>You are {roleLabel === "Owner" ? "the owner" : `${roleLabel === "Admin" ? "an admin" : "a member"}`}</span> : null}
              <span className={roleLabel ? metaDot : undefined}>Created {dateLabel(workspace.data.createdAt)}</span>
              {!discussions.isLoading && !discussions.isError ? <span className={metaDot}>{countLabel(discussionItems.length, Boolean(discussions.hasNextPage), "discussion", "discussions")}</span> : null}
            </div>}
          />

          {week ? <ThisWeek card={week} /> : null}

          <section aria-labelledby="recent-discussions-heading" className="min-w-0">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
              <h2 id="recent-discussions-heading" className="type-section-title m-0">Recent discussions</h2>
              {recent.length > 0 ? <Link href={discussionsHref} className={`${textAction} text-sm`}>View all discussions</Link> : null}
            </div>
            {discussions.isLoading && !discussions.data ? (
              <div role="status" aria-label="Loading recent discussions" className="border-y border-border">
                {[1, 2, 3, 4].map((item) => (
                  <div key={item} aria-hidden="true" className="flex items-center gap-3 border-t border-border py-4 first:border-t-0">
                    <span className="size-8 shrink-0 animate-pulse bg-surface-active" />
                    <span className="flex-1 space-y-2">
                      <span className="block h-4 w-2/3 animate-pulse rounded-sm bg-surface-active" />
                      <span className="block h-3 w-1/3 animate-pulse rounded-sm bg-surface-subtle" />
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {discussions.error ? (
              <div>
                <ErrorState
                  title={discussionDenied ? "Discussion access restricted" : discussions.data ? "Could not refresh discussions" : "Could not load discussions"}
                  description={discussionDenied ? "You may no longer have access to these discussions." : "Please try again in a moment."}
                />
                {!discussionDenied ? <button type="button" onClick={() => void discussions.refetch()} className="mt-3 text-sm font-semibold text-brand-link hover:text-brand-link-hover">Try again</button> : null}
              </div>
            ) : null}
            {!discussions.isLoading && !discussions.error && discussionItems.length === 0 ? (
              <div className="border-y border-border py-10">
                <h3 className="type-card-title m-0">Begin with a clear question.</h3>
                <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">No discussions yet. Share an update or ask what the project needs next; the replies will stay with it.</p>
                <ButtonLink href={`${discussionsHref}#new-discussion`} variant="primary" className="mt-5" icon={<Plus size={15} aria-hidden="true" />}>Start the first discussion</ButtonLink>
              </div>
            ) : null}
            {recent.length > 0 ? (
              <DiscussionTable workspaceId={workspaceId} label="Recent discussions" discussions={recent}
                canManage={(item) => Boolean(user && (item.author?.id === user.id || canViewMembers))} />
            ) : null}
          </section>

          <LatestDecisions workspaceId={workspaceId} />
          <RecentActivity workspaceId={workspaceId} />
        </div>

        <ContextPanel label="Workspace context" className="canopy-rise">
          {canViewMembers ? (
            <section aria-labelledby="home-members-heading">
              <h2 id="home-members-heading" className="type-card-title m-0 mb-2">Contributors</h2>
              {members.isLoading && !members.data ? (
                <div role="status" aria-label="Loading contributors" className="space-y-3">
                  <span className="block h-4 w-3/4 animate-pulse rounded-sm bg-surface-active" />
                  <span className="block h-4 w-1/2 animate-pulse rounded-sm bg-surface-subtle" />
                </div>
              ) : null}
              {members.error ? (
                <div>
                  <ErrorState
                    title={memberDenied ? "Contributor access restricted" : "Could not load contributors"}
                    description={memberDenied ? "Contributor details are not available to your current role." : "Please try again in a moment."}
                  />
                  {!memberDenied ? <button type="button" onClick={() => void members.refetch()} className="mt-3 text-sm font-semibold text-brand-link hover:text-brand-link-hover">Try again</button> : null}
                </div>
              ) : null}
              {members.data && !members.error ? (
                <>
                  <p className="m-0 text-sm text-text-secondary">{countLabel(memberItems.length, Boolean(members.hasNextPage), "contributor", "contributors")}</p>
                  <div className="mt-2"><DataTable
                    label="Contributors"
                    hideHeader
                    rows={memberItems.slice(0, 6)}
                    rowKey={(member) => member.id}
                    rowName={(member) => resolveUserIdentity(member.user).label}
                    columns={[
                      { key: "name", header: "Person", cell: (member) => {
                        const identity = resolveUserIdentity(member.user);
                        return <RowTitle icon={<UserAvatar name={identity.avatarName} photo={identity.photo} className="size-7" />}>{identity.label}</RowTitle>;
                      } },
                      { key: "role", header: "Role", from: "details", cell: (member) => member.role.charAt(0) + member.role.slice(1).toLowerCase() },
                      { key: "username", header: "Username", from: "details", cell: (member) => `@${member.user.username}` },
                    ]}
                    actions={() => [{ key: "manage", label: "Manage in Members", icon: UsersRound, href: membersHref }]}
                  /></div>
                  <Link href={membersHref} className={`${textAction} text-sm`}>View contributors</Link>
                </>
              ) : null}
            </section>
          ) : null}
          <section aria-labelledby="home-note-heading" className="border-t border-border pt-7">
            <h2 id="home-note-heading" className="type-card-title m-0">Give each question a place to grow.</h2>
            <p className="m-0 mt-2 text-text-secondary">Share enough context to invite a useful reply. Keep follow-up decisions in the same discussion so others can find them later.</p>
          </section>
        </ContextPanel>
      </div>
    </div>
  );
}
