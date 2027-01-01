import type { Prisma } from "../../app/generated/prisma/client";
import {
  CAPABILITIES,
  DEFAULT_LOWEST,
  roleHolds,
  sortAuthorities,
  type Authority,
  type CapabilityKey,
  type CapabilityLowest,
} from "../../lib/enterprise/capabilities";
import { redis } from "../cache/redis";
import { prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { captureError } from "../observability/sentry";
import { recordPermissionDenied } from "../observability/security-events";
import { fullMemberRole, type FullRole } from "./membership";

// Capabilities (H7 TDD, Foundation; FRD FR-14, FR-17). A person holds a
// capability in a workspace when they are a full member and their role is
// at least its lowest role (the workspace's CapabilityPolicy row, or the
// default), or a grant applies to them directly or through an active team.
// Owners hold every capability; guests hold none. With no policy rows the
// answer equals the permission matrix before H7.
//
// requireWorkspaceAction maps its capability-backed actions here, so every
// existing call site applies the policy unchanged. The role is read fresh on
// every check (a removed member loses everything at once); the policy and
// the person's grants are cached in Redis for 60 seconds under a version
// that any policy, grant, team or role change bumps after commit.

type Db = Prisma.TransactionClient;
type DenialRecorder = typeof recordPermissionDenied;

export type CapabilityGrantRow = { capability: CapabilityKey; teamId: string | null; scope: "ALL" | "TEAM_OWN" };

// What the cache holds: everything but the role.
type CapabilityInputs = {
  lowest: Record<CapabilityKey, CapabilityLowest>;
  grants: CapabilityGrantRow[];
};

export type EffectiveCapabilities = {
  role: FullRole;
  lowest: Record<CapabilityKey, CapabilityLowest>;
  // Authorities that apply to every item, strongest first.
  caps: Partial<Record<CapabilityKey, Authority[]>>;
  // FINALIZE_DECISION grants limited to a team's own decisions: the team ids.
  teamOwn: Partial<Record<CapabilityKey, string[]>>;
};

const CACHE_SECONDS = 60;
const versionKey = (workspaceId: string) => `caps:v:${workspaceId}`;
const cacheKey = (workspaceId: string, version: string, userId: string) => `caps:${workspaceId}:${version}:${userId}`;

// The channel setting that predates H7 is CREATE_CHANNEL's policy (no row for it).
function channelLowest(setting: "MEMBERS" | "MANAGERS"): CapabilityLowest {
  return setting === "MANAGERS" ? "ADMIN" : "MEMBER";
}

async function loadInputs(db: Db, workspaceId: string, userId: string): Promise<CapabilityInputs> {
  const [workspace, policies, grants] = await Promise.all([
    db.workspace.findUnique({ where: { id: workspaceId }, select: { channelCreation: true } }),
    db.capabilityPolicy.findMany({ where: { workspaceId }, select: { capability: true, lowestRole: true } }),
    // Grants to the person, and to active teams they belong to.
    db.capabilityGrant.findMany({
      where: {
        workspaceId,
        OR: [
          { userId },
          { team: { archivedAt: null, members: { some: { userId } } } },
        ],
      },
      select: { capability: true, teamId: true, scope: true },
    }),
  ]);
  const lowest = { ...DEFAULT_LOWEST };
  for (const row of policies) lowest[row.capability] = row.lowestRole;
  lowest.CREATE_CHANNEL = channelLowest(workspace?.channelCreation ?? "MEMBERS");
  return { lowest, grants: grants.map((row) => ({ capability: row.capability, teamId: row.teamId, scope: row.scope })) };
}

async function cachedInputs(db: Db, workspaceId: string, userId: string): Promise<CapabilityInputs> {
  let key: string | null = null;
  try {
    const version = (await redis.get(versionKey(workspaceId))) ?? "0";
    key = cacheKey(workspaceId, version, userId);
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as CapabilityInputs;
  } catch {
    // Without Redis, compute each time.
    key = null;
  }
  const inputs = await loadInputs(db, workspaceId, userId);
  if (key) await redis.set(key, JSON.stringify(inputs), "EX", CACHE_SECONDS).catch(() => undefined);
  return inputs;
}

// Pure: the capability set from a role and the inputs. Exported for tests.
export function resolveCapabilities(role: FullRole, inputs: CapabilityInputs): EffectiveCapabilities {
  const caps: Partial<Record<CapabilityKey, Authority[]>> = {};
  const teamOwn: Partial<Record<CapabilityKey, string[]>> = {};
  for (const { key, grants } of CAPABILITIES) {
    const authorities: Authority[] = [];
    if (roleHolds(role, inputs.lowest[key])) authorities.push(`role:${role}`);
    if (grants !== "none") {
      for (const grant of inputs.grants) {
        if (grant.capability !== key) continue;
        if (grant.teamId === null) authorities.push("grant:person");
        else if (grant.scope === "TEAM_OWN") (teamOwn[key] ??= []).push(grant.teamId);
        else authorities.push(`grant:team:${grant.teamId}`);
      }
    }
    if (authorities.length) caps[key] = sortAuthorities([...new Set(authorities)]);
  }
  return { role, lowest: inputs.lowest, caps, teamOwn };
}

// The person's capability set, or null when they are not a full member.
export async function effectiveCapabilities(workspaceId: string, userId: string, db: Db = prismaTx): Promise<EffectiveCapabilities | null> {
  const role = await fullMemberRole(db, workspaceId, userId);
  if (!role) return null;
  return resolveCapabilities(role, await cachedInputs(db, workspaceId, userId));
}

// The authority a capability is held by, or null. decisionTeamId lets a
// FINALIZE_DECISION grant scoped to a team's own decisions apply.
export function authorityFor(effective: EffectiveCapabilities, capability: CapabilityKey, options: { decisionTeamId?: string | null } = {}): Authority | null {
  const held = effective.caps[capability]?.[0];
  if (held) return held;
  const teamId = options.decisionTeamId;
  if (teamId && effective.teamOwn[capability]?.includes(teamId)) return `grant:team:${teamId}`;
  return null;
}

export function holdsCapability(effective: EffectiveCapabilities | null, capability: CapabilityKey, options: { decisionTeamId?: string | null } = {}): boolean {
  return effective !== null && authorityFor(effective, capability, options) !== null;
}

// Checks a capability and returns the authority it is held by; denials go
// through the domain's recorder, as requireWorkspaceAction's do.
export async function requireCapability(
  workspaceId: string,
  userId: string,
  capability: CapabilityKey,
  requestId: string,
  // action: the name denials are recorded under (requireWorkspaceAction passes its own).
  options: { decisionTeamId?: string | null; recordDenied?: DenialRecorder; db?: Db; action?: string } = {},
): Promise<{ role: FullRole; authority: Authority }> {
  const recordDenied = options.recordDenied ?? recordPermissionDenied;
  const effective = await effectiveCapabilities(workspaceId, userId, options.db);
  const action = options.action ?? capability.toLowerCase();
  if (!effective) {
    await recordDenied({ requestId, userId, workspaceId, action, reason: "not_workspace_member", timestamp: new Date().toISOString() });
    throw new AppError("FORBIDDEN", "You are not a member of this workspace.");
  }
  const authority = authorityFor(effective, capability, options);
  if (!authority) {
    // Recorded as the matrix recorded it before H7, so the counters keep their meaning.
    await recordDenied({ requestId, userId, workspaceId, action, reason: `role_${effective.role.toLowerCase()}_not_allowed`, timestamp: new Date().toISOString() });
    throw new AppError("FORBIDDEN", "Insufficient permissions for this action.");
  }
  return { role: effective.role, authority };
}

// After a policy, grant, team membership, team archive or role change has
// committed: the next check reads fresh inputs (FR-17).
export async function bumpCapabilityVersion(workspaceId: string): Promise<void> {
  try {
    await redis.incr(versionKey(workspaceId));
  } catch (error) {
    captureError(error, { area: "capabilities" });
  }
}

// The authority a person holds a capability by, or null, without throwing
// (callers that keep their own refusal copy, such as finalize).
export async function capabilityAuthority(
  db: Db,
  workspaceId: string,
  userId: string,
  capability: CapabilityKey,
  options: { decisionTeamId?: string | null } = {},
): Promise<Authority | null> {
  const effective = await effectiveCapabilities(workspaceId, userId, db);
  return effective ? authorityFor(effective, capability, options) : null;
}
