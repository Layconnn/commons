"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import type { ActivityFilter } from "@repo/validators/activity";
import { EmptyState, ErrorState } from "@/components/common/StateNotice";
import { useWorkspaceActivity } from "@/hooks/useActivity";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { viaSuffix, type ViaKind } from "@/lib/enterprise/audit-labels";
import { authorityFromSummary } from "@/lib/enterprise/authority";
import { PROJECT_STATUS_LABELS } from "@/lib/work/labels";

type Summary = Record<string, string | number | boolean | null> | null;
export type ActivityEntry = {
  id: string;
  kind: string;
  createdAt: Date | string;
  actor: { id: string | null; label: string };
  subjectType: string;
  subjectId: string;
  available: boolean;
  discussion: { id: string; title: string } | null;
  summary: Summary;
  // How it was made (H7 FR-3); null or absent for the app.
  via?: { kind: ViaKind; label: string | null } | null;
};

const FILTERS: Array<{ value: ActivityFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "discussions", label: "Discussions" },
  { value: "comments", label: "Replies" },
  { value: "decisions", label: "Decisions" },
  { value: "channels", label: "Channels" },
  { value: "pages", label: "Pages" },
  { value: "work", label: "Work" },
  { value: "members", label: "Members" },
];

const ROLE_LABELS: Record<string, string> = { OWNER: "owner", ADMIN: "admin", MEMBER: "member", GUEST: "guest" };
const roleLabel = (value: unknown) => (typeof value === "string" ? ROLE_LABELS[value] ?? value.toLowerCase() : "member");
const summaryText = (summary: Summary, key: string, fallback: string) => {
  const value = summary?.[key];
  return typeof value === "string" && value.trim() ? value : fallback;
};

export function timeAgo(value: Date | string, now = Date.now()) {
  const seconds = Math.round((new Date(value).getTime() - now) / 1000);
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 31_536_000], ["month", 2_592_000], ["week", 604_800], ["day", 86_400], ["hour", 3_600], ["minute", 60],
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return "just now";
}

const linkClass = "font-medium text-brand-link underline-offset-2 hover:underline";

// Turns one event into a sentence. The subject links only while it still exists;
// otherwise it is plain text, with a note when the reader might expect a link.
export function describeActivity(item: ActivityEntry, workspaceId: string): { lead: string; subject: ReactNode; tail?: string; gone?: boolean } {
  const base = `/workspace/${workspaceId}`;
  const subjectLink = (href: string, label: string) =>
    item.available ? <Link href={href} className={linkClass}>{label}</Link> : <span className="font-medium">{label}</span>;
  const plain = (label: string) => <span className="font-medium">{label}</span>;
  const discussionTitle = item.discussion?.title ?? summaryText(item.summary, "title", "a discussion");
  const question = summaryText(item.summary, "question", "a decision");
  const member = summaryText(item.summary, "member", "a member");
  const gone = !item.available;

  switch (item.kind) {
    case "DISCUSSION_CREATED": return { lead: "started", subject: subjectLink(`${base}/discussions/${item.subjectId}`, discussionTitle), gone };
    case "DISCUSSION_UPDATED": return { lead: "edited", subject: subjectLink(`${base}/discussions/${item.subjectId}`, discussionTitle), gone };
    case "DISCUSSION_DELETED": return { lead: "deleted the discussion", subject: plain(discussionTitle) };
    case "COMMENT_CREATED":
    case "COMMENT_UPDATED":
    case "COMMENT_DELETED": {
      const lead = item.kind === "COMMENT_CREATED" ? "replied in" : item.kind === "COMMENT_UPDATED" ? "edited a reply in" : "deleted a reply in";
      const subject = item.discussion
        ? <Link href={`${base}/discussions/${item.discussion.id}`} className={linkClass}>{item.discussion.title}</Link>
        : plain("a deleted discussion");
      return { lead, subject };
    }
    case "COMMENT_PINNED":
    case "COMMENT_UNPINNED": {
      const discussionId = summaryText(item.summary, "discussionId", "");
      const title = item.discussion?.title ?? summaryText(item.summary, "title", "a discussion");
      return {
        lead: item.kind === "COMMENT_PINNED" ? "pinned a reply in" : "unpinned a reply in",
        subject: discussionId ? subjectLink(`${base}/discussions/${discussionId}`, title) : plain(title),
        tail: item.summary?.excerpt ? `: “${summaryText(item.summary, "excerpt", "")}”` : undefined,
      };
    }
    case "DECISION_PROPOSED": return { lead: "proposed", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_EDITED": return { lead: "edited the proposal", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_FINALIZED": return {
      lead: "finalized",
      subject: subjectLink(`${base}/decisions/${item.subjectId}`, question),
      ...(item.summary?.overrideReason ? { tail: "before the review rule was met" } : {}),
      gone,
    };
    case "DECISION_REVIEW_REQUESTED": return { lead: `asked ${summaryText(item.summary, "reviewer", "a member")} to review`, subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_REVIEW_RESPONDED": return item.summary?.response === "OBJECTED" || item.summary?.response === "DISAGREE_COMMIT"
      ? { lead: item.summary?.response === "OBJECTED" ? "objected to" : "disagreed and committed to", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), tail: item.summary?.note ? `: “${summaryText(item.summary, "note", "")}”` : undefined, gone }
      : { lead: "approved", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_REVIEW_WITHDRAWN": return item.summary?.reason === "left the workspace"
      ? { lead: `withdrew ${summaryText(item.summary, "reviewer", "a reviewer")}'s review after they left, on`, subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone }
      : { lead: `withdrew the review request to ${summaryText(item.summary, "reviewer", "a reviewer")} on`, subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_REVIEWS_RESET": return { lead: "changed the proposal and asked reviewers again on", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_REVIEW_RULE_CHANGED": return { lead: "changed the review rule on", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_SUPERSEDED": return {
      lead: "replaced",
      subject: subjectLink(`${base}/decisions/${item.subjectId}`, question),
      tail: `with “${summaryText(item.summary, "replacementQuestion", "a newer decision")}”`,
      gone,
    };
    // Public Premises (FR-33, FR-36): Commons reopens, a person keeps.
    case "DECISION_REOPENED": return { lead: "reopened", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), tail: item.summary?.cause ? `: ${summaryText(item.summary, "cause", "")}` : undefined, gone };
    case "DECISION_KEPT": return { lead: "kept", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), tail: item.summary?.reason ? `: “${summaryText(item.summary, "reason", "")}”` : undefined, gone };
    case "DECISION_DELETED": return { lead: "deleted the decision", subject: plain(question) };
    // Signature depth (H2 FRD, FR-39).
    case "DECISION_PROMOTED_FROM_COMMENT": return { lead: "promoted a reply to the proposal", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_DETAILS_CHANGED": return { lead: "changed the details of", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_DISSENT_RECORDED": return { lead: "recorded dissent on", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_DISSENT_EDITED": return { lead: "edited their dissent on", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_DISSENT_WITHDRAWN": return { lead: "withdrew their dissent on", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_LINKED": return {
      lead: "linked",
      subject: subjectLink(`${base}/decisions/${item.subjectId}`, question),
      tail: `to “${summaryText(item.summary, "otherQuestion", "another decision")}”`,
      gone,
    };
    case "DECISION_UNLINKED": return {
      lead: "removed a link from",
      subject: subjectLink(`${base}/decisions/${item.subjectId}`, question),
      tail: `to “${summaryText(item.summary, "otherQuestion", "another decision")}”`,
      gone,
    };
    case "DECISION_REVISITED": return { lead: "revisited", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    case "DECISION_OUTCOME_REVIEWED": return { lead: "reviewed the outcome of", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    // Real time (H3 FRD, FR-64): public channels and non-private polls only;
    // summaries carry public channel names, never message text.
    case "CHANNEL_CREATED":
    case "CHANNEL_UPDATED":
    case "CHANNEL_ARCHIVED":
    case "CHANNEL_UNARCHIVED": {
      const channel = subjectLink(`${base}/c/${item.subjectId}`, `#${summaryText(item.summary, "name", "a channel")}`);
      if (item.kind === "CHANNEL_CREATED") return { lead: "created the channel", subject: channel, gone };
      if (item.kind === "CHANNEL_ARCHIVED") return { lead: "archived", subject: channel, gone };
      if (item.kind === "CHANNEL_UNARCHIVED") return { lead: "unarchived", subject: channel, gone };
      const change = summaryText(item.summary, "change", "");
      if (change === "renamed") return { lead: "renamed", subject: plain(`#${summaryText(item.summary, "previousName", "a channel")}`), tail: `to #${summaryText(item.summary, "name", "")}` };
      return { lead: change === "topic" ? "changed the topic of" : change === "description" ? "changed the description of" : "updated", subject: channel, gone };
    }
    case "POLL_CREATED":
    case "POLL_CLOSED":
    case "POLL_CONVERTED": {
      const conversationId = summaryText(item.summary, "conversationId", "");
      const discussionId = summaryText(item.summary, "discussionId", "");
      const place = conversationId
        ? subjectLink(`${base}/c/${conversationId}`, `#${summaryText(item.summary, "channel", "a channel")}`)
        : discussionId ? subjectLink(`${base}/discussions/${discussionId}`, item.discussion?.title ?? summaryText(item.summary, "title", "a discussion")) : plain("a discussion");
      if (item.kind === "POLL_CONVERTED") {
        const decisionId = summaryText(item.summary, "decisionId", "");
        return { lead: "converted a poll into", subject: decisionId ? subjectLink(`${base}/decisions/${decisionId}`, question) : plain(question) };
      }
      return { lead: item.kind === "POLL_CREATED" ? "started a poll in" : "closed a poll in", subject: place };
    }
    case "DECISION_PROMOTED_FROM_MESSAGE": return { lead: "promoted a message to the proposal", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), gone };
    // Knowledge (H4 FRD, FR-70): pages outside Private only; summaries carry
    // titles, never content. A page made private since reads "a private page".
    case "PAGE_CREATED":
    case "PAGE_ARCHIVED":
    case "PAGE_RESTORED":
    case "PAGE_VERIFIED":
    case "PAGE_VERSION_NAMED":
    case "DATABASE_CREATED": {
      const isPrivate = item.summary?.private === true;
      const title = isPrivate ? "a private page" : summaryText(item.summary, "title", "Untitled");
      const page = isPrivate ? plain(title) : subjectLink(`${base}/pages/${item.subjectId}`, title);
      if (item.kind === "PAGE_CREATED") return { lead: "created the page", subject: page, gone: gone && !isPrivate };
      if (item.kind === "DATABASE_CREATED") return { lead: "created the database", subject: page, gone: gone && !isPrivate };
      if (item.kind === "PAGE_ARCHIVED") return { lead: "moved to the trash", subject: plain(title) };
      if (item.kind === "PAGE_RESTORED") return { lead: "restored", subject: page, gone: gone && !isPrivate };
      if (item.kind === "PAGE_VERIFIED") return { lead: "verified", subject: page, ...(item.summary?.until && !isPrivate ? { tail: `until ${summaryText(item.summary, "until", "")}` } : {}), gone: gone && !isPrivate };
      return { lead: `saved the version “${summaryText(item.summary, "name", "Untitled")}” of`, subject: page, gone: gone && !isPrivate };
    }
    case "DECISION_PROPOSED_FROM_PAGE": return {
      lead: "proposed",
      subject: subjectLink(`${base}/decisions/${item.subjectId}`, question),
      ...(typeof item.summary?.pageTitle === "string" && item.summary.pageTitle ? { tail: `from the page “${item.summary.pageTitle}”` } : {}),
      gone,
    };
    // Work (H5 FRD, FR-76): summaries carry keys, titles, names and numbers,
    // never descriptions. Rules and the sweep act as "Commons automation ·
    // <rule>" and "Commons".
    case "TASK_CREATED":
    case "TASK_COMPLETED":
    case "TASK_DELETED": {
      const key = summaryText(item.summary, "key", "");
      const title = summaryText(item.summary, "title", "a task");
      const label = key ? `${key} ${title}` : title;
      if (item.kind === "TASK_DELETED") return { lead: "deleted the task", subject: plain(label) };
      const task = key ? subjectLink(`${base}/tasks/${encodeURIComponent(key)}`, label) : plain(label);
      return { lead: item.kind === "TASK_CREATED" ? "created the task" : "completed", subject: task, gone };
    }
    case "PROJECT_CREATED":
    case "PROJECT_UPDATED": {
      const project = subjectLink(`${base}/projects/${item.subjectId}`, summaryText(item.summary, "name", "a project"));
      if (item.kind === "PROJECT_CREATED") return { lead: "created the project", subject: project, gone };
      const from = PROJECT_STATUS_LABELS[summaryText(item.summary, "from", "") as keyof typeof PROJECT_STATUS_LABELS];
      const to = PROJECT_STATUS_LABELS[summaryText(item.summary, "to", "") as keyof typeof PROJECT_STATUS_LABELS];
      return { lead: "changed the status of", subject: project, ...(from && to ? { tail: `from ${from} to ${to}` } : {}), gone };
    }
    case "CYCLE_STARTED":
    case "CYCLE_COMPLETED": {
      const number = typeof item.summary?.number === "number" ? item.summary.number : null;
      const cycle = number ? subjectLink(`${base}/cycles/${number}`, `Cycle ${number}`) : plain("a cycle");
      return { lead: item.kind === "CYCLE_STARTED" ? "started" : "completed", subject: cycle, gone };
    }
    case "DECISION_DELIVERED": return { lead: "finished the work on", subject: subjectLink(`${base}/decisions/${item.subjectId}`, question), tail: "· Delivered", gone };
    case "GITHUB_CONNECTED": return { lead: "connected GitHub", subject: plain(summaryText(item.summary, "account", "")) };
    case "GITHUB_DISCONNECTED": return { lead: "disconnected GitHub", subject: plain(summaryText(item.summary, "account", "")) };
    case "AUTOMATION_CREATED":
    case "AUTOMATION_DISABLED": {
      const rule = subjectLink(`${base}/automations?rule=${item.subjectId}`, summaryText(item.summary, "name", "a rule"));
      return item.kind === "AUTOMATION_CREATED"
        ? { lead: "created the rule", subject: rule, gone }
        : { lead: "turned off the rule", subject: rule, tail: "after 5 failed runs", gone };
    }
    case "QUESTION_ASKED":
    case "QUESTION_ANSWERED":
    case "QUESTION_REOPENED": {
      const discussionId = summaryText(item.summary, "discussionId", "");
      const title = item.discussion?.title ?? summaryText(item.summary, "title", "a discussion");
      const lead = item.kind === "QUESTION_ASKED" ? "asked a question in" : item.kind === "QUESTION_ANSWERED" ? "answered a question in" : "reopened a question in";
      return { lead, subject: discussionId ? subjectLink(`${base}/discussions/${discussionId}`, title) : plain(title) };
    }
    case "MEMBER_ADDED": return item.summary?.via === "invite"
      ? { lead: "joined with an invite link", subject: "", tail: `as ${roleLabel(item.summary?.role)}` }
      : { lead: "added", subject: plain(member), tail: `as ${roleLabel(item.summary?.role)}` };
    case "MEMBER_ROLE_CHANGED": return { lead: "changed the role of", subject: plain(member), tail: `from ${roleLabel(item.summary?.previousRole)} to ${roleLabel(item.summary?.role)}` };
    case "MEMBER_REMOVED": return item.summary?.left === true
      ? { lead: "left the workspace", subject: "" }
      : { lead: "removed", subject: plain(member) };
    case "OWNERSHIP_TRANSFERRED": return { lead: "transferred ownership to", subject: plain(member) };
    case "WORKSPACE_CREATED": return { lead: "created the workspace", subject: plain(summaryText(item.summary, "name", "")) };
    case "WORKSPACE_UPDATED": return item.summary?.previousName && item.summary.previousName === item.summary.name && item.summary.previousSlug !== item.summary.slug
      ? { lead: "changed the workspace address to", subject: plain(`/${summaryText(item.summary, "slug", "")}`) }
      : { lead: "renamed the workspace to", subject: plain(summaryText(item.summary, "name", "a new name")) };
    // Intelligence (H6 FRD, FR-49): the workspace switch only, never AI use.
    case "AI_ENABLED": return item.summary?.renewedTerms === true
      ? { lead: "accepted the new AI terms", subject: "" }
      : { lead: "turned on AI", subject: "" };
    case "AI_DISABLED": return { lead: "turned off AI", subject: "" };
    // Teams and imports (H7 FRD, FR-78): names and counts only.
    case "TEAM_CREATED":
    case "TEAM_UPDATED":
    case "TEAM_ARCHIVED":
    case "TEAM_RESTORED":
    case "TEAM_MEMBERS_CHANGED": {
      const handle = summaryText(item.summary, "handle", "");
      const name = summaryText(item.summary, "name", handle || "a team");
      const team = handle ? subjectLink(`${base}/teams/${encodeURIComponent(handle)}`, name) : plain(name);
      if (item.kind === "TEAM_CREATED") return { lead: "created the team", subject: team, gone };
      if (item.kind === "TEAM_UPDATED") return { lead: "changed the team", subject: team, gone };
      if (item.kind === "TEAM_ARCHIVED") return { lead: "archived the team", subject: team, gone };
      if (item.kind === "TEAM_RESTORED") return { lead: "restored the team", subject: team, gone };
      const added = typeof item.summary?.added === "number" ? item.summary.added : 0;
      const removed = typeof item.summary?.removed === "number" ? item.summary.removed : 0;
      const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;
      if (added && removed) return { lead: `added ${people(added)} to and removed ${people(removed)} from`, subject: team, gone };
      if (added) return { lead: `added ${people(added)} to`, subject: team, gone };
      if (removed) return { lead: `removed ${people(removed)} from`, subject: team, gone };
      return { lead: "changed the members of", subject: team, gone };
    }
    case "IMPORT_COMPLETED":
    case "IMPORT_UNDONE": {
      const source = plain(summaryText(item.summary, "name", "an import"));
      const parts = ([["pages", "page"], ["databases", "database"], ["tasks", "task"]] as const).flatMap(([key, one]) => {
        const count = item.summary?.[key];
        return typeof count === "number" && count > 0 ? [`${count} ${count === 1 ? one : key}`] : [];
      });
      return item.kind === "IMPORT_COMPLETED"
        ? { lead: "imported", subject: source, ...(parts.length ? { tail: `(${parts.join(", ")})` } : {}) }
        : { lead: "undid the import", subject: source };
    }
    default: return { lead: "made a change", subject: null };
  }
}

export function RecentActivity({ workspaceId }: { workspaceId: string }) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const activity = useWorkspaceActivity(workspaceId, filter);
  const items: ActivityEntry[] = activity.data?.pages.flatMap((page) => page.items) ?? [];
  const denied = ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(activity.error?.data?.code ?? "");

  return (
    <section aria-labelledby="recent-activity-heading" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="recent-activity-heading" className="type-canopy-label m-0">Recent activity</h2>
        <SegmentedControl label="Filter activity" options={FILTERS} value={filter} onChange={setFilter} />
      </div>

      {activity.isLoading && !activity.data ? (
        <div role="status" aria-label="Loading recent activity" className="mt-5 border-t border-border-subtle">
          {[1, 2, 3].map((row) => (
            <div key={row} aria-hidden="true" className="border-b border-border-subtle py-4">
              <span className="block h-4 w-3/4 animate-pulse rounded-sm bg-surface-active" />
            </div>
          ))}
        </div>
      ) : null}

      {activity.error ? (
        <div className="mt-5">
          <ErrorState
            title={denied ? "Activity unavailable" : activity.data ? "Could not refresh activity" : "Could not load activity"}
            description={denied ? "You may no longer have access to this workspace." : "Please try again in a moment."}
            onRetry={denied ? undefined : () => void activity.refetch()}
            retrying={activity.isFetching}
          />
        </div>
      ) : null}

      {!activity.isLoading && !activity.error && !items.length ? (
        <div className="mt-5">
          <EmptyState
            title={filter === "all" ? "No activity yet" : "Nothing here yet"}
            description={filter === "all"
              ? "New discussions, replies, decisions and membership changes will appear here."
              : "Try another filter, or check back after the team's next change."}
          />
        </div>
      ) : null}

      {items.length && !denied ? (
        <ol className="mt-5 border-t border-border-subtle" aria-label="Recent activity">
          {items.map((item) => {
            const sentence = describeActivity(item, workspaceId);
            // By what authority a decision was finalized or replaced (H7 FR-18).
            const authority = authorityFromSummary(item.summary);
            const via = viaSuffix(item.via?.kind, item.via?.label);
            return (
              <li key={item.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border-subtle py-3.5 text-sm">
                <p className="min-w-0 flex-1 wrap-anywhere text-text-secondary">
                  <span className="font-semibold text-text-primary">{item.actor.label}</span> {sentence.lead}{sentence.subject ? <> {sentence.subject}</> : null}
                  {sentence.tail ? ` ${sentence.tail}` : null}
                  {authority ? <span className="text-text-muted"> ({authority})</span> : null}
                  {via ? <span className="text-text-muted"> {via}</span> : null}
                  {sentence.gone ? <span className="text-text-muted"> (no longer available)</span> : null}
                </p>
                <time dateTime={new Date(item.createdAt).toISOString()} className="shrink-0 text-xs text-text-muted">{timeAgo(item.createdAt)}</time>
              </li>
            );
          })}
        </ol>
      ) : null}

      {activity.hasNextPage && !denied ? (
        <button
          type="button"
          disabled={activity.isFetchingNextPage}
          onClick={() => void activity.fetchNextPage()}
          className="mt-4 min-h-11 rounded-sm border border-border px-4 text-sm font-semibold text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60"
        >
          {activity.isFetchingNextPage ? "Loading..." : "Load more activity"}
        </button>
      ) : null}
    </section>
  );
}
