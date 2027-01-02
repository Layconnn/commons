"use client";

import type { CapabilityExplain, CapabilityKey } from "@repo/validators/enterprise";

import { ORGANIZATION_PAGES, type OrganizationPage } from "@/lib/enterprise/capabilities";
import { trpc } from "@/lib/trpc/api-client";

export type Capabilities = {
  // Undefined until the answer arrives; controls stay hidden until then.
  data: CapabilityExplain | undefined;
  isLoading: boolean;
  // Not a full member, or the workspace is gone.
  denied: boolean;
  role: CapabilityExplain["role"] | undefined;
  // Whether the viewer may use a capability. teamId: for a decision of that
  // team, whose members may hold FINALIZE_DECISION for their own decisions.
  can: (capability: CapabilityKey, options?: { teamId?: string | null }) => boolean;
  // Whether the viewer is known not to hold a capability most members have:
  // false until the answer arrives, so everyday controls don't flicker.
  denies: (capability: CapabilityKey) => boolean;
  // Whether an Organization page is theirs to open (FR-1).
  canOpen: (page: OrganizationPage) => boolean;
};

// What the viewer may do in a workspace (H7 TDD, Foundation; FRD FR-19), for
// showing and hiding controls; the server checks every action again.
// Policy, grant, team and role changes refresh it live (permissions.changed).
export function useCapabilities(workspaceId: string | undefined, enabled = true): Capabilities {
  const query = trpc.permissions.mine.useQuery({ workspaceId: workspaceId ?? "" }, { enabled: Boolean(workspaceId) && enabled, staleTime: 60_000, retry: false });
  const code = query.error?.data?.code;
  const denied = code === "NOT_FOUND" || code === "FORBIDDEN" || code === "UNAUTHORIZED";
  const data = denied ? undefined : query.data;
  const can: Capabilities["can"] = (capability, options) => {
    const row = data?.capabilities.find((item) => item.capability === capability);
    return Boolean(row && (row.allowed || (options?.teamId && row.teamOwnOnly.includes(options.teamId))));
  };
  return {
    data,
    isLoading: query.isLoading,
    denied,
    role: data?.role,
    can,
    denies: (capability) => Boolean(data) && !can(capability),
    canOpen: (page) => Boolean(data?.pages.includes(page)) && ORGANIZATION_PAGES.some((item) => item.key === page),
  };
}
