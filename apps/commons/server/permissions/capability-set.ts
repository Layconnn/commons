import type { CapabilityExplain, CapabilityReason } from "@repo/validators/enterprise";

import { CAPABILITIES, ORGANIZATION_PAGES, type CapabilityKey } from "../../lib/enterprise/capabilities";
import { effectiveCapabilities, holdsCapability, type EffectiveCapabilities } from "../enterprise/capabilities";
import { AppError } from "../errors/app-error";

// One person's capabilities with the reasons (H7 TDD, Foundation; FRD FR-1,
// FR-19). permissions.mine answers for the viewer; row 3's explain checks who
// is asking, then calls this for someone else.

function reasonsFor(effective: EffectiveCapabilities, capability: CapabilityKey): CapabilityReason[] {
  const reasons: CapabilityReason[] = (effective.caps[capability] ?? []).map((authority) => {
    if (authority.startsWith("role:")) return { kind: "role", role: effective.role };
    if (authority === "grant:person") return { kind: "grant", teamId: null, scope: "ALL" };
    return { kind: "grant", teamId: authority.slice("grant:team:".length), scope: "ALL" };
  });
  for (const teamId of effective.teamOwn[capability] ?? []) reasons.push({ kind: "grant", teamId, scope: "TEAM_OWN" });
  return reasons.length ? reasons : [{ kind: "none" }];
}

// The Organization pages a capability set opens (FR-1).
export function organizationPages(effective: EffectiveCapabilities): string[] {
  return ORGANIZATION_PAGES.filter(({ rule }) => {
    if (rule === "member") return true;
    if (rule === "owner") return effective.role === "OWNER";
    if (rule === "owner-or-export") return effective.role === "OWNER" || holdsCapability(effective, "EXPORT_WORKSPACE");
    return holdsCapability(effective, rule);
  }).map((page) => page.key);
}

export async function capabilitySet(workspaceId: string, userId: string): Promise<CapabilityExplain> {
  const effective = await effectiveCapabilities(workspaceId, userId);
  // A guest or a stranger learns nothing about the workspace (FR-2).
  if (!effective) throw new AppError("NOT_FOUND", "Workspace not found.");
  return {
    workspaceId,
    userId,
    role: effective.role,
    capabilities: CAPABILITIES.map(({ key }) => ({
      capability: key,
      allowed: holdsCapability(effective, key),
      teamOwnOnly: holdsCapability(effective, key) ? [] : effective.teamOwn[key] ?? [],
      reasons: reasonsFor(effective, key),
    })),
    pages: organizationPages(effective),
  };
}
