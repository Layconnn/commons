"use client";

import { StatusPill } from "@/components/ui/Canopy";
import { trpc } from "@/lib/trpc/api-client";

// "No two-step" beside someone the rule holds back (H7 FR-87), for the Owner
// and Admins while the rule is on. Nobody else asks, and the server refuses
// them. One query for the whole list.
export function NoTwoStep({ workspaceId, userId, viewerRole }: { workspaceId: string; userId: string; viewerRole: string | undefined }) {
  const manages = viewerRole === "OWNER" || viewerRole === "ADMIN";
  const people = trpc.twoStepRule.people.useQuery({ workspaceId }, { enabled: manages, staleTime: 60_000 });
  return manages && people.data?.without.includes(userId) ? <StatusPill tone="attention" className="whitespace-nowrap">No two-step</StatusPill> : null;
}
