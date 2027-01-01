import type { PremiseFindingRow } from "@repo/validators/premise";

import { prisma } from "../db/prisma";
import { curatorIds, curatorState } from "./curator";

// Apart from curator.service, because Home and the digest worker load this and
// need nothing of Next.js.

export async function openFindings(): Promise<PremiseFindingRow[]> {
  const rows = await prisma.premiseFinding.findMany({
    where: { status: "OPEN" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, createdAt: true, premise: { select: { number: true, statement: true } } },
  });
  return rows.map((row) => ({ id: row.id, number: row.premise.number, statement: row.premise.statement, createdAt: row.createdAt }));
}

// The card on a curator's Home (FR-18). Everyone else costs no query, and
// learns nothing: the field is not there.
export async function findingsForHome(userId: string): Promise<PremiseFindingRow[]> {
  if (!curatorIds().has(userId) || (await curatorState(userId)) !== "curator") return [];
  return openFindings();
}
