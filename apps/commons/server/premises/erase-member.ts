import type { Prisma } from "../../app/generated/prisma/client";

type Tx = Prisma.TransactionClient;

// How an event reads once the curator who made it is gone (TDD, "Who reads the
// new fields"). The register is public, so it does not say "Former member",
// which names a place in a workspace.
export const ERASED_CURATOR = "A curator";

// Public Premises at account erasure, inside the erasure transaction. Their
// answers on decisions stay with the notes, answered by "Former member". What
// they did as a curator stays too, without them: no premise, answer, change or
// date moves, so the public record of a fact reads as before. In every
// workspace, including those they had already left.
export async function erasePremisesForMember(tx: Tx, userId: string, label: string): Promise<void> {
  await tx.decisionPremiseNotice.updateMany({ where: { answeredById: userId }, data: { answeredById: null, answeredByLabel: label } });
  await tx.premiseEvent.updateMany({ where: { actorId: userId }, data: { actorId: null, actorLabel: ERASED_CURATOR } });
  await tx.premiseChange.updateMany({ where: { confirmedById: userId }, data: { confirmedById: null } });
  await tx.premiseChange.updateMany({ where: { correctedById: userId }, data: { correctedById: null } });
  await tx.premiseFinding.updateMany({ where: { settledById: userId }, data: { settledById: null } });
}
