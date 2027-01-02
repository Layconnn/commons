"use client";

import { liveStatusText } from "./presenceLabel";
import { useNowUntil, useWorkspaceStatuses } from "./PresenceProvider";

// A member's status next to their name (real time FRD, F8; FR-32): the emoji
// and text, cut to one line with the whole status in the tooltip. Gone at
// its expiry without a refresh; nothing renders without a status.
export type StatusTextProps = {
  workspaceId: string;
  userId: string;
  className?: string;
};

export function StatusText({ workspaceId, userId, className = "" }: StatusTextProps) {
  const statuses = useWorkspaceStatuses(workspaceId);
  const status = statuses.data?.find((entry) => entry.userId === userId) ?? null;
  const now = useNowUntil([status]);
  const text = liveStatusText(status, now);
  if (!text) return null;
  return <span title={text} className={`inline-block min-w-0 max-w-full truncate align-bottom text-xs font-normal text-text-secondary ${className}`}>
    <span className="sr-only">Status: </span>{text}
  </span>;
}
