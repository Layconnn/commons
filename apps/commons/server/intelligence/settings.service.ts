import type { AiFeedbackInput, AiSettingsView, AiUsageInput, SetAiEnabledInput, UsageSummary } from "@repo/validators/intelligence";
import type { AiOutcome, Prisma } from "../../app/generated/prisma/client";

import { disclosureLines } from "../../lib/ai/disclosure";
import { aiConfigured, aiTerms, currentTermsVersion } from "../ai/config";
import { deleteWorkspaceCache } from "../ai/cache";
import { aiWorkspaceState } from "../ai/state";
import { usageSummary } from "../ai/usage";
import { prisma, prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { activityActorLabel, recordActivity } from "../services/activity.service";
import { getMembershipRole, requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";

type Tx = Prisma.TransactionClient;

// Intelligence settings (H6 TDD, Settings and shared components; FRD F1,
// FR-1 to FR-3, FR-8, FR-9, FR-49). Every member reads the switch's state;
// managers (UPDATE_WORKSPACE: the owner and admins) turn AI on or off,
// accept new terms and see usage. Turning AI on or off writes one activity
// event in the same transaction, which becomes intelligence.changed (w).
// Feedback stores a rating and a reason, never text.

const NOT_FOUND = "Workspace not found.";
const UNKNOWN_OUTPUT = "Unknown AI output.";
// Outputs a member saw and can rate (FR-9).
const RATEABLE: AiOutcome[] = ["OK", "CACHED", "NOT_FOUND"];

const WORKSPACE_SELECT = {
  name: true, aiEnabled: true, aiTermsVersion: true, aiChangedById: true, aiChangedAt: true,
} as const;

type WorkspaceAi = Prisma.WorkspaceGetPayload<{ select: typeof WORKSPACE_SELECT }>;

async function requireMemberRole(userId: string, workspaceId: string) {
  const role = await getMembershipRole(workspaceId, userId);
  if (!role) throw new AppError("NOT_FOUND", NOT_FOUND);
  return role;
}

async function loadWorkspace(db: Tx, workspaceId: string): Promise<WorkspaceAi> {
  const workspace = await db.workspace.findUnique({ where: { id: workspaceId }, select: WORKSPACE_SELECT });
  if (!workspace) throw new AppError("NOT_FOUND", NOT_FOUND);
  return workspace;
}

// The workspace's state, whatever the viewer's own preference: settings
// describe the switch, not the viewer's entry points.
async function viewOf(db: Tx, workspaceId: string, workspace: WorkspaceAi, canManage: boolean): Promise<AiSettingsView> {
  const [state, changedBy] = await Promise.all([
    aiWorkspaceState(db, workspaceId),
    workspace.aiChangedById ? db.user.findUnique({ where: { id: workspace.aiChangedById }, select: { name: true, username: true } }) : null,
  ]);
  const terms = aiTerms();
  return {
    state: { state: state.state, terms: state.terms, ...(state.retryAfterMs ? { retryAfterMs: state.retryAfterMs } : {}) },
    enabled: workspace.aiEnabled,
    termsVersion: workspace.aiTermsVersion,
    currentTermsVersion: currentTermsVersion(),
    changedBy: changedBy ? activityActorLabel(changedBy) : null,
    changedAt: workspace.aiChangedAt?.toISOString() ?? null,
    disclosure: disclosureLines(terms),
    canManage,
    configured: aiConfigured(),
  };
}

export const intelligenceSettingsService = {
  async settings(userId: string, workspaceId: string): Promise<AiSettingsView> {
    const role = await requireMemberRole(userId, workspaceId);
    return viewOf(prismaTx, workspaceId, await loadWorkspace(prismaTx, workspaceId), role !== "MEMBER");
  },

  // FR-2, FR-3, FR-49. Idempotent: asking for the state the workspace is
  // already in changes nothing and writes no event.
  async setEnabled(userId: string, input: SetAiEnabledInput, requestId: string, now = new Date()): Promise<AiSettingsView> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.UPDATE_WORKSPACE, requestId);
    if (input.enabled && !aiConfigured()) throw new AppError("PRECONDITION_FAILED", "AI isn't set up on this server.");
    const current = currentTermsVersion();
    const workspace = await prisma.$transaction(async (tx) => {
      const before = await loadWorkspace(tx, input.workspaceId);
      if (input.enabled) {
        if (input.acceptTerms !== true) throw new AppError("BAD_REQUEST", "Check the box to confirm you understand how AI works in Commons.");
        // Only a workspace that is off, or on under older terms, changes.
        const changed = await tx.workspace.updateMany({
          where: { id: input.workspaceId, OR: [{ aiEnabled: false }, { aiTermsVersion: null }, { aiTermsVersion: { not: current } }] },
          data: { aiEnabled: true, aiTermsVersion: current, aiChangedById: userId, aiChangedAt: now },
        });
        if (changed.count) {
          await recordActivity(tx, {
            workspaceId: input.workspaceId, actorUserId: userId, kind: "AI_ENABLED", subjectType: "WORKSPACE", subjectId: input.workspaceId,
            summary: { termsVersion: current, renewedTerms: before.aiEnabled },
          });
        }
      } else {
        const changed = await tx.workspace.updateMany({
          where: { id: input.workspaceId, aiEnabled: true },
          data: { aiEnabled: false, aiChangedById: userId, aiChangedAt: now },
        });
        if (changed.count) {
          // Cached answers, briefs, drafts and checks go with the switch (FR-2).
          await deleteWorkspaceCache(tx, input.workspaceId);
          await recordActivity(tx, { workspaceId: input.workspaceId, actorUserId: userId, kind: "AI_DISABLED", subjectType: "WORKSPACE", subjectId: input.workspaceId });
        }
      }
      return loadWorkspace(tx, input.workspaceId);
    });
    return viewOf(prismaTx, input.workspaceId, workspace, true);
  },

  // FR-8: managers only.
  async usage(userId: string, input: AiUsageInput, requestId: string): Promise<UsageSummary> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.UPDATE_WORKSPACE, requestId);
    return usageSummary(input.workspaceId, input.days);
  },

  // FR-9: once per output and member, changeable. The output must be the
  // member's own, or shared (the digest brief) in a workspace they are in.
  async feedback(userId: string, input: AiFeedbackInput) {
    const usageId = BigInt(input.usageId);
    const usage = await prisma.aiUsage.findUnique({ where: { id: usageId }, select: { workspaceId: true, userId: true, feature: true, outcome: true } });
    if (!usage || !RATEABLE.includes(usage.outcome) || (usage.userId !== null && usage.userId !== userId)) throw new AppError("NOT_FOUND", UNKNOWN_OUTPUT);
    if (!(await getMembershipRole(usage.workspaceId, userId))) throw new AppError("NOT_FOUND", UNKNOWN_OUTPUT);
    // A reason explains "Not helpful" only.
    const reason = input.rating === "NOT_HELPFUL" ? input.reason ?? null : null;
    const row = await prisma.aiFeedback.upsert({
      where: { usageId_userId: { usageId, userId } },
      create: { usageId, userId, workspaceId: usage.workspaceId, feature: usage.feature, rating: input.rating, reason },
      update: { rating: input.rating, reason },
      select: { rating: true, reason: true },
    });
    // The usage panel's helpful share follows.
    emitLive({ k: "intelligence.usage", w: usage.workspaceId, by: userId });
    return row;
  },
};
