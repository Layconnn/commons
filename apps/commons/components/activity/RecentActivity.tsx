"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import type { ActivityFilter } from "@repo/validators/activity";
import { GuestLabel } from "@/components/common/GuestLabel";
import { EmptyState, ErrorState } from "@/components/common/StateNotice";
import { useWorkspaceActivity } from "@/hooks/useActivity";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { activitySentence, type ActivityEntry } from "@/lib/activity/sentence";
import { viaSuffix } from "@/lib/enterprise/audit-labels";
import { authorityFromSummary } from "@/lib/enterprise/authority";

export type { ActivityEntry } from "@/lib/activity/sentence";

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

// One event's sentence, with its subject as a link while it still exists.
export function describeActivity(item: ActivityEntry, workspaceId: string): { lead: string; subject: ReactNode; tail?: string; gone?: boolean } {
  const { subject, ...sentence } = activitySentence(item, workspaceId);
  return {
    ...sentence,
    subject: !subject ? null : subject.href
      ? <Link href={subject.href} className={linkClass}>{subject.label}</Link>
      : <span className="font-medium">{subject.label}</span>,
  };
}

export function RecentActivity({ workspaceId }: { workspaceId: string }) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const activity = useWorkspaceActivity(workspaceId, filter);
  const items: ActivityEntry[] = activity.data?.pages.flatMap((page) => page.items) ?? [];
  const denied = ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(activity.error?.data?.code ?? "");

  return (
    <section aria-labelledby="recent-activity-heading" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="recent-activity-heading" className="type-section-title m-0">Recent activity</h2>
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
              <li key={item.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border py-3.5">
                <p className="min-w-0 flex-1 wrap-anywhere text-text-secondary">
                  <span className="font-semibold text-text-primary">{item.actor.label}</span><GuestLabel workspaceId={workspaceId} member={item.actor} /> {sentence.lead}{sentence.subject ? <> {sentence.subject}</> : null}
                  {sentence.tail ? ` ${sentence.tail}` : null}
                  {authority ? <span className="text-text-muted"> ({authority})</span> : null}
                  {via ? <span className="text-text-muted"> {via}</span> : null}
                  {sentence.gone ? <span className="text-text-muted"> (no longer available)</span> : null}
                </p>
                <time dateTime={new Date(item.createdAt).toISOString()} className="shrink-0 text-sm text-text-muted">{timeAgo(item.createdAt)}</time>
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
          className="mt-4 min-h-9 rounded-sm border border-control-border bg-surface px-4 pointer-coarse:min-h-11 text-sm font-semibold text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60"
        >
          {activity.isFetchingNextPage ? "Loading..." : "Load more activity"}
        </button>
      ) : null}
    </section>
  );
}
