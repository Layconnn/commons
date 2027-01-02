"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { DataTable, RowLink, RowTitle, type DataColumn } from "@/components/ui/DataTable";
import { PageIntro } from "@/components/ui/PageIntro";
import type { RowAction } from "@/components/ui/RowMenu";
import { useSharedWithMe } from "@/hooks/useGuests";

import { useViewerIsGuest } from "./GuestContext";
import { KindIcon } from "./GuestItemPicker";
import { accessLabel, dayLabel } from "./guestUI";

// A guest's home (H7 FRD, F4.2): what is shared with them, by kind, each
// opening as usual. Live: it follows guest.changed and the items themselves.
export function SharedWithMe({ workspaceId }: { workspaceId: string }) {
  const shared = useSharedWithMe(workspaceId);
  const guest = useViewerIsGuest();
  const { copyAction, notice } = useListNotice();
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
          <Group id="shared-channels" title="Channels" base={`${base}/c`} copyAction={copyAction} items={data.channels} name={(channel) => channel.name} icon={() => <KindIcon kind="CHANNEL" />} columns={[
            { key: "unread", header: "Unread", width: "w-28", cell: (channel) => channel.unread ? `${channel.unread} unread` : "All read" },
          ]} />
          <Group id="shared-pages" title="Pages" base={`${base}/pages`} copyAction={copyAction} items={data.pages} name={(page) => page.title.trim() || "Untitled"} icon={(page) => page.icon ? <span aria-hidden="true" className="w-4 text-center leading-none">{page.icon}</span> : <KindIcon kind="PAGE" />} columns={[
            { key: "access", header: "You can", width: "w-44", from: "sm", cell: (page) => accessLabel("PAGE", page.access) },
          ]} />
          <Group id="shared-decisions" title="Decisions" base={`${base}/decisions`} copyAction={copyAction} items={data.decisions} name={(decision) => decision.question} icon={() => <KindIcon kind="DECISION" />} columns={[
            { key: "status", header: "Status", width: "w-28", cell: (decision) => <DecisionStatus status={decision.status} /> },
          ]} />
        </div>}
    {notice}
  </div>;
}

function Group<Item extends { id: string }>({ id, title, base, items, name, icon, columns, copyAction }: {
  id: string;
  title: string;
  base: string;
  items: Item[];
  name: (item: Item) => string;
  icon: (item: Item) => ReactNode;
  columns: DataColumn<Item>[];
  copyAction: (path: string) => RowAction;
}) {
  if (!items.length) return null;
  const href = (item: Item) => `${base}/${item.id}`;
  return <section aria-labelledby={id} className="min-w-0">
    <h2 id={id} className="type-card-title m-0 mb-3">{title}</h2>
    <DataTable
      label={title}
      rows={items}
      rowKey={(item) => item.id}
      rowName={name}
      columns={[{ key: "name", header: "Name", cell: (item) => <RowTitle icon={icon(item)}><RowLink href={href(item)}>{name(item)}</RowLink></RowTitle> }, ...columns]}
      button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: href(item) })}
      actions={(item) => [copyAction(href(item))]}
    />
  </section>;
}
