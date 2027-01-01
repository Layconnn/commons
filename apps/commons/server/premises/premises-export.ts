import { premiseNumber } from "../../lib/premises/name";
import { prisma } from "../db/prisma";

// Public Premises in an account export (FRD FR-28, FR-60; TDD, "Who reads the
// new fields"): the person's answers to notices on decisions with their notes,
// and what they did as a curator, in their own words.
//
// Left out on purpose: the words of a decision that a notice matched, which may
// be someone else's and in a workspace they have left; and the text of a
// premise, which is in the public register or still a private draft.

export async function exportPremises(userId: string) {
  const premise = { select: { number: true } } as const;
  const [answers, events, changes] = await Promise.all([
    prisma.decisionPremiseNotice.findMany({
      where: { answeredById: userId },
      select: { workspaceId: true, decisionId: true, answer: true, note: true, answeredAt: true, premise },
      orderBy: [{ answeredAt: "asc" }, { id: "asc" }],
    }),
    prisma.premiseEvent.findMany({ where: { actorId: userId }, select: { kind: true, detail: true, createdAt: true, premise }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    prisma.premiseChange.findMany({
      where: { OR: [{ confirmedById: userId }, { correctedById: userId }] },
      select: { fromAnswer: true, toAnswer: true, changedOn: true, summary: true, sourceUrl: true, confirmedById: true, confirmedAt: true, correctedById: true, correctedAt: true, correction: true, premise },
      orderBy: [{ confirmedAt: "asc" }, { id: "asc" }],
    }),
  ]);

  return {
    premiseAnswers: answers.map(({ premise: about, ...row }) => ({ ...row, premise: premiseNumber(about.number) })),
    curatorActions: events.map((row) => {
      // What they chose and wrote; the rest of the detail is the fact's text.
      const { reason, note } = row.detail as { reason?: string; note?: string | null };
      return { premise: premiseNumber(row.premise.number), action: row.kind, reason: reason ?? null, note: note ?? null, at: row.createdAt };
    }),
    curatorChanges: changes.map((row) => {
      const corrected = row.correctedById === userId;
      return {
        premise: premiseNumber(row.premise.number), from: row.fromAnswer, to: row.toAnswer, changedOn: row.changedOn, summary: row.summary, sourceUrl: row.sourceUrl,
        confirmedByYou: row.confirmedById === userId, confirmedAt: row.confirmedAt,
        correctedByYou: corrected, correctedAt: corrected ? row.correctedAt : null, correction: corrected ? row.correction : null,
      };
    }),
  };
}
