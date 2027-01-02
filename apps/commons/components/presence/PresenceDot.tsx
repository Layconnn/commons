"use client";

import type { PresenceStateValue } from "@repo/validators/presence";

import { presenceName } from "./presenceLabel";
import { useMemberPresence } from "./PresenceProvider";

// A presence dot on an avatar (real time FRD, F8; FR-34): shape as well as
// colour (Active filled, Away a hollow ring, Do not disturb a dot with a
// bar), and an accessible name such as "Ada, Active" that includes the
// status. The same text is the tooltip.
export type PresenceDotProps = {
  workspaceId: string;
  userId: string;
  label: string;
  className?: string;
};

const SHAPES: Record<PresenceStateValue, string> = {
  active: "bg-success",
  away: "border-2 border-text-muted bg-surface",
  dnd: "bg-danger",
};

export function PresenceDotShape({ state, name, className = "" }: { state: PresenceStateValue; name: string; className?: string }) {
  return <span
    role="img"
    aria-label={name}
    title={name}
    data-presence={state}
    className={`inline-grid size-3 shrink-0 place-items-center rounded-full ring-2 ring-surface ${SHAPES[state]} ${className}`}
  >
    {state === "dnd" ? <span aria-hidden="true" className="h-0.5 w-1.5 rounded-full bg-surface" /> : null}
  </span>;
}

export function PresenceDot({ workspaceId, userId, label, className }: PresenceDotProps) {
  const { state, status, now } = useMemberPresence(workspaceId, userId);
  return <PresenceDotShape state={state} name={presenceName(label, state, status, now)} className={className} />;
}
