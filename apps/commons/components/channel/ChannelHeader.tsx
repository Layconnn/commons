"use client";

import { Archive, Lock } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import type { ConversationDetail } from "@repo/validators/conversation";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { StatusPill } from "@/components/ui/Canopy";
import { textAction } from "@/components/ui/textAction";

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

  // The flag leaves the address, so a reload does not open it again.
  useEffect(() => {
    if (params?.get("add") !== "1") return;
    const next = new URLSearchParams(params.toString());
    next.delete("add");
    router.replace(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-8 gap-y-3">
    <div className="min-w-0 flex-[1_1_20rem]">
      <p className="type-canopy-title m-0 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[1.75rem] sm:text-[2.125rem]" aria-hidden="true">
        {conversation.kind === "PRIVATE_CHANNEL" ? <Lock className="size-5 shrink-0 text-text-secondary" strokeWidth={2} /> : null}
        <span className="min-w-0 wrap-anywhere">{conversation.name}</span>
        {conversation.archivedAt ? <StatusPill tone="neutral" className="font-sans tracking-normal"><Archive size={12} aria-hidden="true" />Archived</StatusPill> : null}
      </p>
      <p className="m-0 mt-1.5 line-clamp-2 max-w-[72ch] wrap-anywhere text-text-secondary" title={conversation.topic ?? undefined}>
        {conversation.topic || (conversation.description ? conversation.description.split("\n")[0] : conversation.kind === "PRIVATE_CHANNEL" ? "Private channel" : "Public channel")}
      </p>
    </div>
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
      {/* H6 slots (channel header actions): intelligence rows fill their own component's body. */}
      {guest ? null : <AskScopeItem workspaceId={workspaceId} kind="channel" id={conversation.id} label={`#${conversation.name ?? "channel"}`} variant="button" />}
      {/* /H6 slots */}
      <button type="button" onClick={() => setDetails("people")} aria-label={`${participantsLabel(conversation.memberCount)}. Show people`}
        className={textAction}>
        {participantsLabel(conversation.memberCount)}
      </button>
      <button type="button" onClick={() => setDetails("about")} aria-label="Channel details" className={textAction}>
        Details
      </button>
    </div>
    {details ? <ChannelDetails workspaceId={workspaceId} conversation={conversation} initialTab={details} onClose={() => setDetails(null)}
      onAddPeople={() => { setDetails(null); setAdding(true); }} /> : null}
    {adding ? <AddPeopleDialog workspaceId={workspaceId} conversationId={conversation.id} channelName={conversation.name ?? ""} onClose={() => setAdding(false)} /> : null}
  </div>;
}
