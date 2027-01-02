"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { Compass, Hash, Lock, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

import { railCount, railHeading, railHeadingButton, railIcon, railLabel, railNote, railRow, railWaiting } from "@/components/shell/rail";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { useChannelCreationPolicy, useSidebarChannels, type SidebarChannel } from "@/hooks/useChannels";
import { mentionCountLabel, unreadBadge, unreadCountLabel } from "@/lib/realtime/labels";

import { CreateChannelDialog } from "./CreateChannelDialog";

// The sidebar's Channels section (real time FRD, FR-10): channels you take
// part in, by name, bold when unread, a mention badge ("3 mentions" for
// screen readers), muted channels dimmed, and "Add channel" (Create, shown
// only when the workspace setting allows you, and Browse). Updates live
// through conversation.changed and message.created. Hidden while the sidebar
// is collapsed to icons, like the other sections.
export type ChannelsNavProps = {
  workspaceId?: string;
  collapsed?: boolean;
  onNavigate?: () => void;
};

function ChannelRow({ workspaceId, channel, active, onNavigate }: { workspaceId: string; channel: SidebarChannel; active: boolean; onNavigate?: () => void }) {
  const muted = channel.notifyLevel === "NOTHING";
  // Muted channels show only mentions (FR-25).
  const unread = !muted && channel.unreadCount > 0;
  const extras = [
    channel.kind === "PRIVATE_CHANNEL" ? "private" : null,
    channel.mentionCount > 0 ? mentionCountLabel(channel.mentionCount) : unread ? unreadCountLabel(channel.unreadCount) : null,
    muted ? "muted" : null,
  ].filter(Boolean);
  return <li className="flex min-w-0">
    <Link href={`/workspace/${workspaceId}/c/${channel.id}`} aria-current={active ? "page" : undefined} onClick={onNavigate} className={`${railRow({ active, strong: unread || channel.mentionCount > 0 })} ${muted && !active ? "opacity-70" : ""}`}>
      {channel.kind === "PRIVATE_CHANNEL" ? <Lock aria-hidden="true" className={railIcon} strokeWidth={1.8} /> : <Hash aria-hidden="true" className={railIcon} strokeWidth={1.8} />}
      <span className="min-w-0 truncate">{channel.name}</span>
      {extras.length ? <span className="sr-only">, {extras.join(", ")}</span> : null}
      {channel.mentionCount > 0
        ? <span aria-hidden="true" className={railCount}>{unreadBadge(channel.mentionCount)}</span>
        : null}
    </Link>
  </li>;
}

export function ChannelsNav({ workspaceId, collapsed = false, onNavigate }: ChannelsNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const shown = workspaceId && !collapsed ? workspaceId : undefined;
  const { channels, loading, failed } = useSidebarChannels(shown);
  const policy = useChannelCreationPolicy(shown);
  const [creating, setCreating] = useState(false);
  if (!workspaceId || collapsed) return null;
  // Access problems show on the page itself; the section stays out of the way.
  if (failed) return null;
  const canCreate = policy.data?.canCreate ?? false;
  const items = channels ?? [];

  return <div>
    <div className={railHeading}>
      <p id="channels-heading" className={railLabel}>Channels</p>
      <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
        <Menu.Trigger asChild>
          <button type="button" aria-label="Add channel" title="Add channel"
            className={railHeadingButton}>
            <Plus size={15} aria-hidden="true" />
          </button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner className="z-50">
            <Menu.Content unstyled className={`${floatPanelClasses} min-w-48 p-1`}>
              {canCreate ? <Menu.Item value="create" onSelect={() => setCreating(true)} unstyled className={`${menuItemClasses} cursor-pointer`}>
                <Plus size={15} aria-hidden="true" /> Create a channel
              </Menu.Item> : null}
              <Menu.Item value="browse" onSelect={() => { onNavigate?.(); router.push(`/workspace/${workspaceId}/channels`); }} unstyled className={`${menuItemClasses} cursor-pointer`}>
                <Compass size={15} aria-hidden="true" /> Browse channels
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </div>
    {loading && !channels ? <div role="status" aria-label="Loading channels">
      {[1, 2].map((row) => <span key={row} aria-hidden="true" className={railWaiting} />)}
    </div> : null}
    {items.length ? <nav aria-labelledby="channels-heading">
      <ul className="flex flex-col">
        {items.map((channel) => <ChannelRow key={channel.id} workspaceId={workspaceId} channel={channel} onNavigate={onNavigate}
          active={pathname === `/workspace/${workspaceId}/c/${channel.id}`} />)}
      </ul>
    </nav> : null}
    {channels && !items.length ? <p className={railNote}>Join a channel to see it here.</p> : null}
    {creating ? <CreateChannelDialog workspaceId={workspaceId} onClose={() => { setCreating(false); onNavigate?.(); }} /> : null}
  </div>;
}
