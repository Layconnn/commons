"use client";

import { Plus, UsersRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { createPortal } from "react-dom";

import { UserAvatar } from "@/components/common/UserAvatar";
import { PresenceDot } from "@/components/presence/PresenceDot";
import { railCount, railHeading, railHeadingButton, railLabel, railNote, railRow, railRowButton, railWaiting } from "@/components/shell/rail";
import { unreadBadge, unreadCountLabel } from "@/lib/realtime/labels";
import { trpc } from "@/lib/trpc/api-client";
import type { ConversationSummary } from "@repo/validators/conversation";

import { NewMessageDialog } from "./NewMessageDialog";
import { conversationPath, directConversations, errorCode } from "./useDirect";

// The sidebar's Direct messages section (real time FRD, F4, FR-14):
// conversations with a message, newest first, each with the other person's
// presence, bold with a count when unread. Close hides one until a new message
// arrives (conversation.hide); New message opens the picker. It updates live:
// message.created, conversation.read and the private conversation.changed
// notices all refresh conversation.list. Hidden while the sidebar is collapsed
// to icons.
export type DirectMessagesNavProps = {
  workspaceId?: string;
  collapsed?: boolean;
  onNavigate?: () => void;
};

function ConversationIcon({ workspaceId, item }: { workspaceId: string; item: ConversationSummary }) {
  if (item.kind === "GROUP") {
    return <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-sidebar-hover">
      <UsersRound className="size-4" strokeWidth={1.8} />
    </span>;
  }
  const other = item.participants[0];
  return <span className="relative shrink-0">
    <UserAvatar name={other?.label ?? item.label} photo={other?.avatarKey} className="size-7 !text-xs" />
    {other ? <PresenceDot workspaceId={workspaceId} userId={other.id} label={other.label} className="absolute -bottom-0.5 -right-0.5" /> : null}
  </span>;
}

export function DirectMessagesNav({ workspaceId, collapsed = false, onNavigate }: DirectMessagesNavProps) {
  const pathname = usePathname();
  const [composing, setComposing] = useState(false);
  const list = trpc.conversation.list.useQuery({ workspaceId: workspaceId ?? "" }, {
    enabled: Boolean(workspaceId) && !collapsed,
    retry: (count, error) => errorCode(error) !== "SERVICE_UNAVAILABLE" && count < 2,
  });
  const utils = trpc.useUtils();
  const hide = trpc.conversation.hide.useMutation({
    onSuccess: (_data, input) => {
      utils.conversation.list.setData({ workspaceId: input.workspaceId }, (current) => current?.filter((item) => item.id !== input.conversationId));
    },
    onSettled: (_data, _error, input) => void utils.conversation.list.invalidate({ workspaceId: input.workspaceId }),
  });
  if (!workspaceId || collapsed) return null;

  const items = directConversations(list.data);
  return <div>
    <div className={railHeading}>
      <p id="direct-messages-heading" className={railLabel}>Direct messages</p>
      <button type="button" onClick={() => setComposing(true)} aria-label="New message" title="New message" className={railHeadingButton}>
        <Plus size={15} aria-hidden="true" />
      </button>
    </div>
    {list.isLoading ? <div role="status" aria-label="Loading direct messages">
      {[1, 2].map((row) => <span key={row} aria-hidden="true" className={railWaiting} />)}
    </div> : null}
    {list.data && !items.length ? <p className={railNote}>Message a teammate, a small group, or yourself.</p> : null}
    {items.length ? <nav aria-labelledby="direct-messages-heading">
      <ul className="flex flex-col">
        {items.map((item) => {
          const href = conversationPath(workspaceId, item.id);
          const active = pathname === href;
          const unread = item.unreadCount > 0 && !active;
          return <li key={item.id} className="group relative flex min-w-0 items-center">
            <Link href={href} aria-current={active ? "page" : undefined} onClick={onNavigate} className={`${railRow({ active, strong: unread })} !pr-12 sm:!pr-3.5 sm:group-hover:!pr-12 sm:group-focus-within:!pr-12`}>
              <ConversationIcon workspaceId={workspaceId} item={item} />
              <span className="min-w-0 truncate">{item.label}</span>
              {unread ? <>
                <span aria-hidden="true" className={railCount}>{unreadBadge(item.unreadCount)}</span>
                <span className="sr-only">, {unreadCountLabel(item.unreadCount)}</span>
              </> : null}
            </Link>
            <button type="button" onClick={() => hide.mutate({ workspaceId, conversationId: item.id })} disabled={hide.isPending}
              aria-label={`Close conversation with ${item.label}`} title="Close"
              className={`${railRowButton(active)} absolute right-2 top-1/2 -translate-y-1/2 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100 disabled:opacity-50`}>
              <X size={14} aria-hidden="true" />
            </button>
          </li>;
        })}
      </ul>
    </nav> : null}
    {hide.error ? <p role="alert" className={railNote}>Could not close the conversation. Please try again.</p> : null}
    {/* On phones this section lives in the navigation drawer: the dialog
        renders at the document's end so it sits above the drawer. */}
    {composing ? createPortal(<NewMessageDialog workspaceId={workspaceId} onClose={() => setComposing(false)} />, document.body) : null}
  </div>;
}
