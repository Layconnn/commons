"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { Ellipsis, EyeOff, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Modal } from "@/components/common/Modal";
import { UserAvatar } from "@/components/common/UserAvatar";
import { PresenceDot } from "@/components/presence/PresenceDot";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { trpc } from "@/lib/trpc/api-client";
import type { ConversationDetail } from "@repo/validators/conversation";

import { directError } from "./useDirect";

// A direct or group message's header (real time FRD, F4, FR-11 to FR-14):
// the people with presence, and the conversation's options: Close (leaves the
// sidebar until a new message arrives) and, in a group, Leave (FR-12). Its
// data is conversation.get, which the private conversation.changed notice
// refreshes, so a person leaving shows at once in everyone's header.
export type DirectHeaderProps = {
  workspaceId: string;
  conversation: ConversationDetail;
};

function subtitle(conversation: ConversationDetail): string {
  if (conversation.self) return "Notes to self";
  if (conversation.kind === "GROUP") return `${conversation.memberCount} people`;
  const other = conversation.participants[0];
  return other?.username ? `@${other.username}` : "Direct message";
}

function LeaveDialog({ workspaceId, conversation, onClose }: { workspaceId: string; conversation: ConversationDetail; onClose: () => void }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const leave = trpc.direct.leave.useMutation({
    onSuccess: () => {
      void utils.conversation.list.invalidate({ workspaceId });
      router.push(`/workspace/${workspaceId}`);
    },
  });
  const error = directError(leave.error, "Could not leave the group. Please try again.");
  return <Modal title="Leave this group?" description={<>You&rsquo;ll stop getting messages from {conversation.label}. Nobody can add you back, but anyone can start a new message with you.</>} onClose={onClose} busy={leave.isPending}>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button variant="ghost" onClick={onClose} disabled={leave.isPending}>Stay</Button>
      <Button variant="danger" onClick={() => leave.mutate({ workspaceId, conversationId: conversation.id })} disabled={leave.isPending}>{leave.isPending ? "Leaving…" : "Leave group"}</Button>
    </div>
  </Modal>;
}

export function DirectHeader({ workspaceId, conversation }: DirectHeaderProps) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [leaving, setLeaving] = useState(false);
  const hide = trpc.conversation.hide.useMutation({
    onSuccess: () => {
      void utils.conversation.list.invalidate({ workspaceId });
      router.push(`/workspace/${workspaceId}`);
    },
  });
  const people = conversation.participants;
  const shown = people.slice(0, 3);
  const hideError = directError(hide.error, "Could not close the conversation. Please try again.");

  return <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
    {conversation.kind === "GROUP" ? <span aria-hidden="true" className="flex shrink-0 -space-x-2">
      {shown.map((person) => <UserAvatar key={person.id} name={person.label} photo={person.avatarKey} className="size-10 ring-2 ring-canvas" />)}
    </span> : <span className="relative shrink-0">
      <UserAvatar name={people[0]?.label ?? conversation.label} photo={people[0]?.avatarKey} className="size-11" />
      {people[0] ? <PresenceDot workspaceId={workspaceId} userId={people[0].id} label={people[0].label} className="absolute -bottom-0.5 -right-0.5" /> : null}
    </span>}
    <div className="min-w-0 flex-[1_1_10rem]">
      <p className="type-canopy-title m-0 line-clamp-2 wrap-anywhere text-[1.5rem] sm:text-[2rem]" aria-hidden="true">{conversation.label}</p>
      <p className="m-0 mt-0.5 truncate text-text-secondary">{subtitle(conversation)}</p>
      {conversation.kind === "GROUP" ? <ul aria-label="People in this conversation" className="sr-only">
        {people.map((person) => <li key={person.id}>{person.label}</li>)}
      </ul> : null}
    </div>
    <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
      <Menu.Trigger asChild>
        <button type="button" aria-label="Conversation options" title="Conversation options"
          className="grid size-9 shrink-0 place-items-center pointer-coarse:size-11 rounded-sm text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
          <Ellipsis size={18} aria-hidden="true" />
        </button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-52 p-1`}>
            <Menu.Item value="close" disabled={hide.isPending} onSelect={() => hide.mutate({ workspaceId, conversationId: conversation.id })} unstyled className={`${menuItemClasses} cursor-pointer`}>
              <EyeOff size={15} aria-hidden="true" /> Close conversation
            </Menu.Item>
            {conversation.kind === "GROUP" ? <Menu.Item value="leave" onSelect={() => setLeaving(true)} unstyled className={`${menuItemClasses} cursor-pointer !text-danger`}>
              <LogOut size={15} aria-hidden="true" /> Leave group
            </Menu.Item> : null}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
    {hideError ? <p role="alert" className="m-0 w-full text-sm text-danger">{hideError}</p> : null}
    {leaving ? <LeaveDialog workspaceId={workspaceId} conversation={conversation} onClose={() => setLeaving(false)} /> : null}
  </div>;
}
