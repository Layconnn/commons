"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { CountBadge } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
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
          <Group id="shared-channels" title="Channels" about="Unread" items={data.channels.map((channel) => ({
            key: channel.id, href: `${base}/c/${channel.id}`, icon: <KindIcon kind="CHANNEL" />, title: channel.name,
            aside: channel.unread ? <CountBadge count={channel.unread} label={`${channel.unread} unread`} /> : "None",
          }))} />
          <Group id="shared-pages" title="Pages" about="You can" items={data.pages.map((page) => ({
            key: page.id, href: `${base}/pages/${page.id}`, icon: page.icon ? <span aria-hidden="true" className="w-4 text-center leading-none">{page.icon}</span> : <KindIcon kind="PAGE" />, title: page.title.trim() || "Untitled",
            aside: <span className="text-xs text-text-muted">{accessLabel("PAGE", page.access)}</span>,
          }))} />
          <Group id="shared-decisions" title="Decisions" about="Status" items={data.decisions.map((decision) => ({
            key: decision.id, href: `${base}/decisions/${decision.id}`, icon: <KindIcon kind="DECISION" />, title: decision.question,
            aside: <DecisionStatus status={decision.status} />,
          }))} />
        </div>}
  </div>;
}

type Item = { key: string; href: string; icon: ReactNode; title: string; aside: ReactNode };

function Group({ id, title, about, items }: { id: string; title: string; about: string; items: Item[] }) {
  if (!items.length) return null;
  return <section aria-labelledby={id} className="min-w-0">
    <h2 id={id} className="type-card-title m-0">{title}</h2>
    <div className="mt-3"><DataTable
      label={title}
      rows={items}
      rowKey={(item) => item.key}
      rowName={(item) => item.title}
      columns={[
        { key: "name", header: "Name", cell: (item) => <RowTitle icon={item.icon}><Link href={item.href} className="underline-offset-4 hover:underline">{item.title}</Link></RowTitle> },
        { key: "about", header: about, width: "w-40", cell: (item) => item.aside },
      ]}
      details={false}
      button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: item.href })}
    /></div>
  </section>;
}
