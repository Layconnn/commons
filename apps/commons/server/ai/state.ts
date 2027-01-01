import type { AiState, AiStateView, AiTerms } from "@repo/validators/intelligence";
import type { Prisma, WorkspaceRole } from "../../app/generated/prisma/client";

import { aiStateMessage } from "../../lib/ai/labels";
import { USER_PER_DAY, WORKSPACE_PER_DAY } from "../../lib/ai/limits";
import { prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { aiConfigured, aiTerms, currentTermsVersion } from "./config";
import { AiStateCause } from "./errors";
import { busyFor, nextMidnight, quotaLeft } from "./quota";
import { fullMemberWhere } from "../enterprise/membership";

// Availability (H6 TDD, AI core; FRD FR-1, FR-3, FR-4, FR-6). Exactly one
// state per entry point, decided on the server: the member's preference
// first (a hidden entry point is absent), then the server's configuration,
// the workspace switch and its accepted terms, and the busy pause.

type Db = Prisma.TransactionClient;

export const WORKSPACE_NOT_FOUND = "Workspace not found.";

export type AiContext = {
  state: AiState;
  workspaceName: string;
  role: WorkspaceRole;
  timeZone: string;
};

// The state for a member, with what the AI core needs next.
export async function aiContext(db: Db, userId: string, workspaceId: string, now = new Date()): Promise<AiContext> {
  const [member, preference] = await Promise.all([
    db.workspaceMember.findFirst({
      where: fullMemberWhere(workspaceId, userId),
      select: { role: true, workspace: { select: { name: true, aiEnabled: true, aiTermsVersion: true } } },
    }),
    db.userPreference.findUnique({ where: { userId }, select: { aiFeatures: true, timeZone: true } }),
  ]);
  if (!member) throw new AppError("NOT_FOUND", WORKSPACE_NOT_FOUND);
  const terms = aiTerms();
  const base = { workspaceName: member.workspace.name, role: member.role, timeZone: preference?.timeZone ?? "UTC" };
  if (preference && !preference.aiFeatures) return { ...base, state: { state: "hidden", terms } };
  const workspaceState = await workspaceAiState(member.workspace, terms, now);
  return { ...base, state: workspaceState };
}

async function workspaceAiState(workspace: { aiEnabled: boolean; aiTermsVersion: string | null }, terms: AiTerms, now: Date): Promise<AiState> {
  if (!aiConfigured()) return { state: "not_configured", terms };
  if (!workspace.aiEnabled) return { state: "off", terms };
  if (workspace.aiTermsVersion !== currentTermsVersion()) return { state: "paused", terms };
  const busy = await busyFor(now.getTime());
  if (busy > 0) return { state: "busy", terms, retryAfterMs: busy };
  return { state: "ready", terms };
}

export async function aiState(db: Db, userId: string, workspaceId: string, now = new Date()): Promise<AiState> {
  return (await aiContext(db, userId, workspaceId, now)).state;
}

// The digest brief has no member, so no preference (FR-43).
export async function aiWorkspaceState(db: Db, workspaceId: string, now = new Date()): Promise<AiState & { workspaceName: string }> {
  const workspace = await db.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, aiEnabled: true, aiTermsVersion: true } });
  if (!workspace) throw new AppError("NOT_FOUND", WORKSPACE_NOT_FOUND);
  return { ...(await workspaceAiState(workspace, aiTerms(), now)), workspaceName: workspace.name };
}

export function aiRefusal(state: AiState, workspaceName: string): AppError {
  return new AppError("PRECONDITION_FAILED", aiStateMessage(state, workspaceName) ?? "AI features are hidden in your preferences.", { cause: new AiStateCause(state) });
}

// Every AI request starts here: anything but ready is refused with
// PRECONDITION_FAILED and the state, without calling the model (FR-1).
export async function requireAiReady(db: Db, userId: string, workspaceId: string, now = new Date()): Promise<AiContext> {
  const context = await aiContext(db, userId, workspaceId, now);
  if (context.state.state !== "ready") throw aiRefusal(context.state, context.workspaceName);
  return context;
}

// intelligence.state (complete in row 1): the state, plus what the member has
// left today; "limited" when a daily budget is used up.
export async function aiStateView(userId: string, workspaceId: string, db: Db = prismaTx, now = new Date()): Promise<AiStateView> {
  const context = await aiContext(db, userId, workspaceId, now);
  const canManage = context.role === "OWNER" || context.role === "ADMIN";
  const limits = { userLimit: USER_PER_DAY, workspaceLimit: WORKSPACE_PER_DAY };
  if (context.state.state !== "ready" && context.state.state !== "busy") {
    return { ...context.state, workspaceName: context.workspaceName, canManage, left: { user: USER_PER_DAY, workspace: WORKSPACE_PER_DAY, ...limits } };
  }
  const left = await quotaLeft({ userId, workspaceId, timeZone: context.timeZone, now }, db);
  const base = { workspaceName: context.workspaceName, canManage, left: { user: left.user, workspace: left.workspace, ...limits } };
  if (context.state.state === "ready") {
    if (left.user <= 0) return { ...base, state: "limited", terms: context.state.terms, limit: "user", resetsAt: nextMidnight(now, context.timeZone).toISOString() };
    if (left.workspace <= 0) return { ...base, state: "limited", terms: context.state.terms, limit: "workspace", resetsAt: nextMidnight(now, "UTC").toISOString() };
    if (left.app <= 0) return { ...base, state: "limited", terms: context.state.terms, limit: "app", resetsAt: nextMidnight(now, "UTC").toISOString() };
  }
  return { ...context.state, ...base };
}
