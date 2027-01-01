"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { CountBadge, SectionLabel } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { useSharedWithMe } from "@/hooks/useGuests";

import { useViewerIsGuest } from "./GuestContext";
import { KindIcon } from "./GuestItemPicker";
import { accessLabel, dayLabel } from "./guestUI";

// A guest's home (H7 FRD, F4.2): what is shared with them, by kind, each
// opening as usual. Live: it follows guest.changed and the items themselves.
export function SharedWithMe({ workspaceId }: { workspaceId: string }) {
  const shared = useSharedWithMe(workspaceId);
  const guest = useViewerIsGuest();
  const base = `/workspace/${workspaceId}`;
  const data = shared.data;

  if (!data) {
    const code = shared.error?.data?.code;
    return <div className="w-full min-w-0 py-6">{!shared.error
      ? <LoadingState label="Loading what is shared with you…" />
      : code === "NOT_FOUND" || code === "FORBIDDEN"
        ? <EmptyState title="Nothing is shared with you here" description="You may no longer have access to this workspace." />
        : <ErrorState title="Could not load what is shared with you" description="Please try again in a moment." onRetry={() => void shared.refetch()} retrying={shared.isFetching} />}</div>;
  }

  const empty = !data.channels.length && !data.pages.length && !data.decisions.length;
  return <div className="w-full min-w-0 max-w-none pb-10">
    <PageIntro eyebrow={data.workspace.name} title="Shared with you" meta={guest
      ? <span>You&rsquo;re a guest in {data.workspace.name}.{data.expiresAt ? <> Your access ends after <time dateTime={new Date(data.expiresAt).toISOString()}>{dayLabel(data.expiresAt)}</time>.</> : null}</span>
      : null} />
    {!guest && empty
      ? <p className="mt-7 text-sm leading-6 text-text-secondary">You&rsquo;re a member here, so the whole workspace is open to you. <Link href={base} className="font-semibold text-brand-link hover:underline">Open {data.workspace.name}</Link></p>
      : empty
        ? <p className="mt-7 text-sm leading-6 text-text-secondary">Nothing is shared with you here right now.</p>
        : <div className="mt-7 flex min-w-0 flex-col gap-9">
          <Group id="shared-channels" title="Channels" items={data.channels.map((channel) => ({
            key: channel.id, href: `${base}/c/${channel.id}`, icon: <KindIcon kind="CHANNEL" />, title: channel.name,
            aside: <CountBadge count={channel.unread} label={`${channel.unread} unread`} />,
          }))} />
          <Group id="shared-pages" title="Pages" items={data.pages.map((page) => ({
            key: page.id, href: `${base}/pages/${page.id}`, icon: page.icon ? <span aria-hidden="true" className="w-4 text-center leading-none">{page.icon}</span> : <KindIcon kind="PAGE" />, title: page.title.trim() || "Untitled",
            aside: <span className="text-xs text-text-muted">{accessLabel("PAGE", page.access)}</span>,
          }))} />
          <Group id="shared-decisions" title="Decisions" items={data.decisions.map((decision) => ({
            key: decision.id, href: `${base}/decisions/${decision.id}`, icon: <KindIcon kind="DECISION" />, title: decision.question,
            aside: <DecisionStatus status={decision.status} />,
          }))} />
        </div>}
  </div>;
}

function Group({ id, title, items }: { id: string; title: string; items: Array<{ key: string; href: string; icon: ReactNode; title: string; aside: ReactNode }> }) {
  if (!items.length) return null;
  return <section aria-labelledby={id} className="min-w-0">
    <SectionLabel id={id}>{title}</SectionLabel>
    <ul className="mt-3 border-t border-border">
      {items.map((item) => <li key={item.key} className="border-b border-border">
        <Link href={item.href} className="flex min-h-12 min-w-0 items-center gap-3 px-2 py-2.5 text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-[3px] focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">
          {item.icon}<span className="min-w-0 flex-1 wrap-anywhere font-semibold">{item.title}</span>{item.aside}
        </Link>
      </li>)}
    </ul>
  </section>;
}
