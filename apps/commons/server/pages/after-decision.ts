import * as Y from "yjs";

import { prisma } from "../db/prisma";
import { scheduleDerive } from "./derive";
import { insertBlockAfter } from "./doc-edit";
import { editPageDoc } from "./doc-store";

// After a decision proposed from a page commits (knowledge FRD, FR-30, FR-66):
// the server inserts an embed of it right after the source block, also on
// Locked pages (the proposer only needs to read the page), through
// editPageDoc(pageId, actor, insertBlockAfter(...)); if the block is gone, at
// the end of the page. The change is stored and relayed like a browser's, so
// open editors receive the embed on the page channel, and a derive follows so
// the decision's "Pages" and the page's projections pick it up (FR-33).
export type DecisionFromPage = {
  id: string;
  workspaceId: string;
  sourcePageId: string;
  sourcePageBlockId: string | null;
  createdById: string | null;
};

// Whether the content already embeds this decision (a retried hook, or a
// meeting line proposed twice): the embed is inserted once.
export function embedsDecision(parent: Y.XmlFragment | Y.XmlElement, decisionId: string): boolean {
  for (const child of parent.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === "decisionEmbed" && child.getAttribute("decisionId") === decisionId) return true;
    if (embedsDecision(child, decisionId)) return true;
  }
  return false;
}

export async function afterDecisionFromPage(decision: DecisionFromPage): Promise<void> {
  // A page purged (or never in this workspace) gets nothing; databases hold no document blocks.
  const page = await prisma.page.findFirst({ where: { id: decision.sourcePageId, workspaceId: decision.workspaceId }, select: { id: true, kind: true } });
  if (!page || page.kind !== "DOC") return;
  const result = await editPageDoc(page.id, decision.createdById ? { userId: decision.createdById } : null, (fragment) => {
    if (embedsDecision(fragment, decision.id)) return;
    insertBlockAfter(fragment, decision.sourcePageBlockId, { type: "decisionEmbed", attrs: { decisionId: decision.id } });
  });
  // Derive now rather than after the 3-second throttle: the embed is the change the proposer waits for.
  if (result) await scheduleDerive(page.id, null);
}
