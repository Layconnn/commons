"use client";

// The sidebar's Channels section (real time FRD, FR-10): channels you take
// part in, bold when unread, a mention badge, and "Add channel".
// Cross-row stub (real time TDD, Client): row 2 replaces the body. Until then it renders nothing.
export type ChannelsNavProps = {
  workspaceId?: string;
  collapsed?: boolean;
  onNavigate?: () => void;
};

export function ChannelsNav(props: ChannelsNavProps) {
  void props;
  return null;
}
