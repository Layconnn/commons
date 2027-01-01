import type { PremiseImportResult } from "@repo/validators/premise";

import { Prisma } from "../../app/generated/prisma/client";
import { premiseFileSchema } from "../../lib/premises/schema";
import { premiseFiles } from "../../premises";
import { prisma } from "../db/prisma";
import { fromFile, type FileColumns } from "./content";
import { emitCuratorChange } from "./curator";

// Brings the premise files into the register as drafts (Public Premises TDD,
// "The premise file"). It publishes nothing and changes nothing that is
// published: a new text for a published premise waits on the curator's screen
// until they publish it too (curator.service, drafts). A new statement needs a
// new number, so a file whose statement changed is left out and named.

type Actor = { id: string; label: string };

export const json = (value: unknown) => (value === null || value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue));

const data = (file: FileColumns) => ({ ...file, content: json(file.content) as Prisma.InputJsonValue, checkTarget: json(file.checkTarget) });

// What an event keeps of a text, for its before and after (FR-28).
export const premiseSnapshot = (text: { answer: string; changedOn: Date | null; sourceUrl: string; checkKind: string | null; checkTarget: unknown; content: unknown; contentHash: string }) => ({
  answer: text.answer, changedOn: text.changedOn?.toISOString().slice(0, 10) ?? null, sourceUrl: text.sourceUrl,
  checkKind: text.checkKind, checkTarget: text.checkTarget ?? null, content: text.content, contentHash: text.contentHash,
}) as Prisma.InputJsonObject;

export function readFiles(files: readonly unknown[] = premiseFiles): FileColumns[] {
  return files.map((file) => fromFile(premiseFileSchema.parse(file)));
}

export async function importDrafts(actor: Actor, files: readonly unknown[] = premiseFiles): Promise<PremiseImportResult> {
  const read = readFiles(files);
  const result = await prisma.$transaction(async (tx) => {
    // One import at a time, so two presses cannot both write the same event.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('premises.import'))`;
    const by = { actorId: actor.id, actorLabel: actor.label };
    const known = new Map((await tx.premise.findMany({ where: { number: { in: read.map((file) => file.number) } } })).map((row) => [row.number, row]));

    const fresh = read.filter((file) => !known.has(file.number));
    const added = fresh.length ? await tx.premise.createManyAndReturn({ data: fresh.map(data), skipDuplicates: true }) : [];
    if (added.length) await tx.premiseEvent.createMany({ data: added.map((row) => ({ ...by, premiseId: row.id, kind: "IMPORTED", detail: { before: null, after: premiseSnapshot(row) } })) });

    let updated = 0;
    const skipped: number[] = [];
    for (const file of read) {
      const row = known.get(file.number);
      if (!row) continue;
      if (row.statement !== file.statement) { skipped.push(file.number); continue; }
      if (row.status !== "DRAFT" || row.contentHash === file.contentHash) continue;
      // The status is asked again: it may have been published since the read above.
      const { count } = await tx.premise.updateMany({ where: { id: row.id, status: "DRAFT" }, data: data(file) });
      if (!count) continue;
      await tx.premiseEvent.create({ data: { ...by, premiseId: row.id, kind: "EDITED", detail: { before: premiseSnapshot(row), after: premiseSnapshot(file) } } });
      updated += 1;
    }
    return { added: added.length, updated, skipped };
  }, { timeout: 30_000, maxWait: 10_000 });
  if (result.added || result.updated) emitCuratorChange({ by: actor.id });
  return result;
}
