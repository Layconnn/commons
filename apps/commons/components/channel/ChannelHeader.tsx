"use client";

import { Archive, Hash, Info, Lock, Users } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import type { ConversationDetail } from "@repo/validators/conversation";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { StatusPill } from "@/components/ui/Canopy";

import { AddPeopleDialog } from "./AddPeopleDialog";
import { ChannelDetails, type ChannelDetailsTab } from "./ChannelDetails";
import { participantsLabel } from "./channelUI";
import { AskScopeItem } from "@/components/intelligence/ask/AskScopeItem";

// A channel's header (real time FRD, F3): name, topic and participant count,
// and Channel details (About, People, Settings). A private channel just
// created opens with Add people (F1, `?add=1`). Updates live: the
// conversation.changed notice refetches conversation.get, which feeds it.
export type ChannelHeaderProps = {
  workspaceId: string;
  conversation: ConversationDetail;
};

export function ChannelHeader({ workspaceId, conversation }: ChannelHeaderProps) {
  const guest = useViewerIsGuest();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [details, setDetails] = useState<ChannelDetailsTab | null>(null);
  // F1: after creating a private channel, Add people opens next.
  const [adding, setAdding] = useState(() => params?.get("add") === "1" && conversation.can.addPeople);
  const Icon = conversation.kind === "PRIVATE_CHANNEL" ? Lock : Hash;

  // The flag leaves the address, so a reload does not open it again.
  useEffect(() => {
    if (params?.get("add") !== "1") return;
    const next = new URLSearchParams(params.toString());
    next.delete("add");
    router.replace(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
    <div className="min-w-0 flex-[1_1_16rem]">
      <p className="m-0 flex min-w-0 items-center gap-1.5 text-lg font-semibold text-text-primary" aria-hidden="true">
        <Icon className="size-[18px] shrink-0 text-text-muted" strokeWidth={2} />
        <span className="min-w-0 truncate">{conversation.name}</span>
        {conversation.archivedAt ? <StatusPill tone="neutral" className="ml-1"><Archive size={12} aria-hidden="true" />Archived</StatusPill> : null}
      </p>
      <p className="m-0 mt-0.5 truncate text-[0.8125rem] text-text-muted" title={conversation.topic ?? undefined}>
        {conversation.topic || (conversation.description ? conversation.description.split("\n")[0] : conversation.kind === "PRIVATE_CHANNEL" ? "Private channel" : "Public channel")}
      </p>
    </div>
    <div className="flex shrink-0 items-center gap-1.5">
      {/* H6 slots (channel header actions): intelligence rows fill their own component's body. */}
      {guest ? null : <AskScopeItem workspaceId={workspaceId} kind="channel" id={conversation.id} label={`#${conversation.name ?? "channel"}`} variant="button" />}
      {/* /H6 slots */}
      <button type="button" onClick={() => setDetails("people")} aria-label={`${participantsLabel(conversation.memberCount)}. Show people`}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-[9px] border border-border-subtle px-2.5 text-[0.8125rem] font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
        <Users size={15} aria-hidden="true" />{conversation.memberCount.toLocaleString("en-US")}
      </button>
      <button type="button" onClick={() => setDetails("about")} aria-label="Channel details" title="Channel details"
        className="grid size-9 place-items-center rounded-[9px] border border-border-subtle text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
        <Info size={16} aria-hidden="true" />
      </button>
    </div>
    {details ? <ChannelDetails workspaceId={workspaceId} conversation={conversation} initialTab={details} onClose={() => setDetails(null)}
      onAddPeople={() => { setDetails(null); setAdding(true); }} /> : null}
    {adding ? <AddPeopleDialog workspaceId={workspaceId} conversationId={conversation.id} channelName={conversation.name ?? ""} onClose={() => setAdding(false)} /> : null}
  </div>;
}
