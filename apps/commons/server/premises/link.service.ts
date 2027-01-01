import type { AnswerNoticeInput, DecisionNoticeView, LinkPremiseInput, UnlinkPremiseInput } from "@repo/validators/premise";
import { DECISION_ASSUMPTIONS_MAX } from "@repo/validators/decision";

import { CHECKS_LIVE } from "../../lib/premises/release";
import { prisma, prismaTx } from "../db/prisma";
import { effectiveCapabilities } from "../enterprise/capabilities";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { saveDetails } from "../services/decision-details.service";
import { entriesForSave, givenAnswers, recheckNotices, saveReasons, syncNotices, type WrittenReason } from "./writing";

// Linking a reason to a public premise, and answering a notice on a saved
// decision (Public Premises FR-29 to FR-31, FR-60, FR-68, FR-69). saveDetails
// holds the rule for who may: whoever can change the decision's assumptions
// (its creator, its owner or a manager), never on a replaced decision. Each
// change tells other open sessions through decision.edited.

type Target = { workspaceId: string; decisionId: string };
const decisionOf = ({ workspaceId, decisionId }: Target) => ({ workspaceId, decisionId });

// Before anything about the decision or the premise is looked up. The
// capability set is empty for a guest, a removed member and a stranger, and all
// three get the answer that a decision which does not exist gives.
async function requireFullMember(userId: string, workspaceId: string) {
  if (!await effectiveCapabilities(workspaceId, userId, prismaTx)) throw new AppError("NOT_FOUND", "Decision not found.");
}

const asIs = (reason: { id: string; text: string }): WrittenReason => ({ id: reason.id, text: reason.text });

export const premiseLinkService = {
  async link(userId: string, input: LinkPremiseInput): Promise<{ version: number }> {
    await requireFullMember(userId, input.workspaceId);
    // Row A8 builds reopening. Until then nothing may say that it happened.
    if (input.reopen && !CHECKS_LIVE) throw new AppError("SERVICE_UNAVAILABLE", "A decision can't be reopened yet. Link the premise only.");
    const entries = await entriesForSave();
    return saveDetails(userId, input, "assumptions", async (tx, decision, actor) => {
      const place = decisionOf(input);
      const reasons = await tx.decisionAssumption.findMany({ where: { decisionId: decision.id }, orderBy: { position: "asc" }, select: { id: true, text: true } });
      if (input.assumptionId && !reasons.some((reason) => reason.id === input.assumptionId)) throw new AppError("NOT_FOUND", "This reason was removed meanwhile.");
      if (!input.assumptionId && reasons.length >= DECISION_ASSUMPTIONS_MAX) throw new AppError("BAD_REQUEST", `A decision has ${DECISION_ASSUMPTIONS_MAX} reasons at most. Remove one first.`);
      const items = reasons.map((reason) => (reason.id === input.assumptionId ? { ...asIs(reason), premise: input.number } : asIs(reason)));
      if (input.text !== undefined) items.push({ text: input.text, premise: input.number });
      const { unlinked } = await saveReasons(tx, place, items, { decided: decision.status === "DECIDED" });
      await syncNotices(tx, place, { actor, entries, unlinked });
      return { linked: input.number };
    });
  },

  async unlink(userId: string, input: UnlinkPremiseInput): Promise<{ version: number }> {
    await requireFullMember(userId, input.workspaceId);
    const entries = await entriesForSave();
    return saveDetails(userId, input, "assumptions", async (tx, decision, actor) => {
      const reasons = await tx.decisionAssumption.findMany({ where: { decisionId: decision.id }, orderBy: { position: "asc" }, select: { id: true, text: true, premise: { select: { number: true } } } });
      const reason = reasons.find((item) => item.id === input.assumptionId);
      if (!reason) throw new AppError("NOT_FOUND", "This reason was removed meanwhile.");
      if (!reason.premise) throw new AppError("CONFLICT", "This reason is not linked to a premise.");
      const { unlinked } = await saveReasons(tx, decisionOf(input), reasons.map((item) => (item.id === reason.id ? { ...asIs(item), premise: null } : asIs(item))));
      await syncNotices(tx, decisionOf(input), { actor, entries, unlinked });
      return { unlinked: reason.premise.number };
    });
  },

  async answer(userId: string, input: AnswerNoticeInput): Promise<{ version: number }> {
    await requireFullMember(userId, input.workspaceId);
    const entries = await entriesForSave();
    return saveDetails(userId, input, "assumptions", async (tx, decision, actor) => {
      const place = decisionOf(input);
      const { reasonsChanged } = await syncNotices(tx, place, { actor, entries, answers: givenAnswers([input]) });
      const saved = await tx.decisionPremiseNotice.findFirst({
        where: { decisionId: decision.id, premise: { number: input.number }, matched: { not: "" } },
        select: { answer: true, note: true },
      });
      // The words or the fact changed since the page was opened, or the number
      // was never one of this decision's.
      if (saved?.answer !== input.answer || saved.note !== (input.note ?? null)) throw new AppError("CONFLICT", "This notice has changed. Reload to see it as it is now.");
      if (reasonsChanged) return { answered: input.number };
      // Only the notice: no revision and no new version, and still live.
      emitLive({ k: "decision.edited", w: input.workspaceId, x: decision.id, by: userId });
      return null;
    });
  },

  // For the Finalize dialog. Anyone who can read the decision as a member.
  async recheck(userId: string, input: Target): Promise<DecisionNoticeView[]> {
    await requireFullMember(userId, input.workspaceId);
    const decision = await prisma.decision.findFirst({ where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null }, select: { id: true } });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    return recheckNotices(prismaTx, decisionOf(input), await entriesForSave());
  },
};
