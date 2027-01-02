import { TRASH_DAYS } from "../../../lib/pages/limits";
import { prisma } from "../../db/prisma";
import type { SweepStep } from "./types";

// Purges pages trashed more than TRASH_DAYS ago, 50 at a time, with their
// descendants, updates, versions, comments and attachments (knowledge FRD,
// FR-9; the deletes cascade, and attachments go through the DeletedFile
// trigger). Only the top of each trashed subtree is deleted: what went with
// it follows by cascade. Nobody is notified: the page left every list when
// it went to the trash.

const BATCH = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

export const purgeTrash: SweepStep = async (now, deadline) => {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * DAY_MS);
  let count = 0;
  for (;;) {
    if (Date.now() >= deadline) return { done: false, count };
    const due = await prisma.page.findMany({
      where: { archivedAt: { lt: cutoff }, OR: [{ parentId: null }, { parent: { archivedAt: null } }] },
      orderBy: { archivedAt: "asc" },
      take: BATCH,
      select: { id: true },
    });
    if (!due.length) return { done: true, count };
    const deleted = await prisma.page.deleteMany({ where: { id: { in: due.map((page) => page.id) }, archivedAt: { lt: cutoff } } });
    count += deleted.count;
    if (due.length < BATCH) return { done: true, count };
  }
};
