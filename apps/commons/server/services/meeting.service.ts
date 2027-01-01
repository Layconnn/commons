import { createHash } from "node:crypto";

import type { z } from "zod";

import { createDecisionInputSchema } from "@repo/validators/decision";
import type { MeetingItems, meetingItemsInputSchema, MeetingProposeInput, MeetingProposeResult, meetingSetFollowUpInputSchema } from "@repo/validators/meeting";

import { blockOrder, findAttendees, findDecisionLines, hasTaskItem } from "../../lib/pages/meeting";
import { docToJson, type PageJson } from "../../lib/pages/schema";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { captureError } from "../observability/sentry";
import { derivePage } from "../pages/derive";
import { findBlock, setBlockAttrs } from "../pages/doc-edit";
import { editPageDoc, loadDoc } from "../pages/doc-store";
import { PAGE_IN_TRASH, requirePage } from "../pages/page.access";
import { activityActorLabel } from "./activity.service";
import { decisionService } from "./decision.service";
import { decisionReviewService } from "./decision-review.service";
import { TASK_GONE, taskSelect, toActionItems } from "./page-task.service";
import { fullMemberWhere } from "../enterprise/membership";

// Meeting notes to decisions (knowledge FRD, F14; FR-64 to FR-68). The
// "From these notes" panel reads a page's decision lines (lib/pages/meeting.ts),
// its action items (the PageTask projection), the attendees mentioned in its
// Attendees block and the decisions sourced from or embedded in it. Proposing
// turns lines into proposals through decisionService.create with the page as
// the source (so the activity event, the page.content notice and the embed
// after the line come from the one creation path, FR-30), each line once even
// when the action repeats; reviews go to attendees who are members. "Follow-up
// for" is stored on the to-do in the page content by a server edit, so every
// open copy shows it, and derive carries it to the decision's Follow-ups.
// Reading and proposing need read access (FRD Permissions: any reader may
// propose); a follow-up changes the content, so it needs edit access.

type ItemsInput = z.infer<typeof meetingItemsInputSchema>;
type FollowUpInput = z.infer<typeof meetingSetFollowUpInputSchema>;
type DecisionOption = MeetingItems["decisions"][number];

const NOT_A_PAGE_DECISION = "Choose a decision proposed from or embedded in this page.";

// The page's content as it is now: projections caught up first, so action
// items and embeds match the lines.
async function currentContent(pageId: string): Promise<PageJson> {
  const meta = await prisma.page.findUnique({ where: { id: pageId }, select: { derivedSeq: true, lastSeq: true } });
  if (meta && meta.derivedSeq < meta.lastSeq) await derivePage(pageId);
  const { doc } = await loadDoc(prisma, pageId);
  try {
    return docToJson(doc);
  } finally {
    doc.destroy();
  }
}

// Decisions proposed from the page (with the block each came from) and
// decisions embedded in it, existing and of the page's workspace.
async function pageDecisions(pageId: string, workspaceId: string) {
  const [sourced, embeds] = await Promise.all([
    prisma.decision.findMany({
      where: { sourcePageId: pageId, workspaceId, deletedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, question: true, status: true, sourcePageBlockId: true },
    }),
    prisma.pageReference.findMany({ where: { pageId, kind: "DECISION_EMBED" }, select: { targetDecisionId: true } }),
  ]);
  const sourcedIds = new Set(sourced.map((decision) => decision.id));
  const embeddedIds = [...new Set(embeds.flatMap((ref) => (ref.targetDecisionId && !sourcedIds.has(ref.targetDecisionId) ? [ref.targetDecisionId] : [])))];
  const embedded = embeddedIds.length
    ? await prisma.decision.findMany({ where: { id: { in: embeddedIds }, workspaceId, deletedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, question: true, status: true } })
    : [];
  const proposed = new Map<string, string>();
  for (const decision of sourced) {
    if (decision.sourcePageBlockId && !proposed.has(decision.sourcePageBlockId)) proposed.set(decision.sourcePageBlockId, decision.id);
  }
  const options: DecisionOption[] = [...sourced, ...embedded].map((decision) => ({ id: decision.id, question: decision.question, status: decision.status }));
  return { proposed, options };
}

// Attendees who are members of the workspace, with their current names.
async function memberAttendees(workspaceId: string, content: PageJson) {
  const mentioned = findAttendees(content);
  if (!mentioned.length) return [];
  const members = await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(workspaceId), userId: { in: mentioned.map((attendee) => attendee.id) } },
    select: { userId: true, user: { select: { name: true, username: true } } },
  });
  const byId = new Map(members.map((member) => [member.userId, activityActorLabel(member.user)]));
  return mentioned.flatMap((attendee) => (byId.has(attendee.id) ? [{ id: attendee.id, label: byId.get(attendee.id)! }] : []));
}

// One creation key per line, derived from the action's key, so repeating the
// action (a double press, a retry) replays each proposal instead of adding one.
const lineKey = (key: string, blockId: string) => `notes:${createHash("sha256").update(`${key}\n${blockId}`).digest("hex").slice(0, 48)}`;

export const meetingService = {
  async items(userId: string, input: ItemsInput): Promise<MeetingItems> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    const content = await currentContent(page.id);
    const [{ proposed, options }, attendees, rows] = await Promise.all([
      pageDecisions(page.id, page.workspaceId),
      memberAttendees(page.workspaceId, content),
      prisma.pageTask.findMany({ where: { pageId: page.id }, select: taskSelect }),
    ]);
    const order = blockOrder(content);
    const sorted = [...rows].sort((a, b) => (order.get(a.blockId) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.blockId) ?? Number.MAX_SAFE_INTEGER));
    const actionItems = await toActionItems(prisma, userId, sorted, page.viewer.canEdit ? new Set([page.id]) : new Set());
    const decisionLines = findDecisionLines(content, proposed).map((line) => ({ blockId: line.blockId, question: line.question, source: line.source, proposedDecisionId: line.proposedDecisionId }));
    return { decisionLines, actionItems, attendees, decisions: options };
  },

  async propose(userId: string, input: MeetingProposeInput): Promise<MeetingProposeResult> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    if (page.isTemplate) throw new AppError("BAD_REQUEST", "Propose from a page, not a template.");
    if (page.archivedAt) throw new AppError("FORBIDDEN", PAGE_IN_TRASH);
    const content = await currentContent(page.id);
    const [{ proposed }, attendees] = await Promise.all([pageDecisions(page.id, page.workspaceId), memberAttendees(page.workspaceId, content)]);
    const lines = new Map(findDecisionLines(content, proposed).map((line) => [line.blockId, line]));
    // Reviews go only to attendees who are members, never to the proposer (FR-66).
    const attendeeIds = new Set(attendees.map((attendee) => attendee.id));
    const reviewerIds = [...new Set(input.reviewerIds)].filter((id) => id !== userId && attendeeIds.has(id));

    const created: MeetingProposeResult["created"] = [];
    const skipped: string[] = [];
    for (const blockId of input.blockIds) {
      const line = lines.get(blockId);
      // Gone, no longer a decision line, or proposed already (FR-65).
      if (!line || line.proposedDecisionId) {
        skipped.push(blockId);
        continue;
      }
      const decision = await decisionService.create(userId, createDecisionInputSchema.parse({
        workspaceId: page.workspaceId,
        question: line.question,
        sourcePageId: page.id,
        sourcePageBlockId: blockId,
        sourceQuote: line.quote,
        idempotencyKey: lineKey(input.idempotencyKey, blockId),
      }));
      created.push({ blockId, decisionId: decision.id });
      if (reviewerIds.length) {
        // The proposal stands even if asking for reviews fails.
        await decisionReviewService.request(userId, { workspaceId: page.workspaceId, decisionId: decision.id, reviewerIds })
          .catch((error: unknown) => captureError(error, { area: "meeting-propose-reviews", decisionId: decision.id }));
      }
    }
    return { created, skipped };
  },

  async setFollowUp(userId: string, input: FollowUpInput): Promise<{ ok: true }> {
    const page = await requirePage(prisma, userId, input.pageId, "edit");
    if (input.decisionId) {
      // Only a decision from this page (FR-68): the projections must be current.
      const content = await currentContent(page.id);
      if (!hasTaskItem(content, input.blockId)) throw new AppError("NOT_FOUND", TASK_GONE);
      const { options } = await pageDecisions(page.id, page.workspaceId);
      if (!options.some((decision) => decision.id === input.decisionId)) throw new AppError("BAD_REQUEST", NOT_A_PAGE_DECISION);
    }
    const outcome = { gone: false };
    await editPageDoc(page.id, { userId }, (fragment) => {
      const found = findBlock(fragment, input.blockId);
      if (!found || found.element.nodeName !== "taskItem") { outcome.gone = true; return; }
      if ((found.element.getAttribute("decisionId") ?? null) === input.decisionId) return;
      setBlockAttrs(fragment, input.blockId, { decisionId: input.decisionId });
    });
    if (outcome.gone) throw new AppError("NOT_FOUND", TASK_GONE);
    // Follow-ups and the panel show it at once (derive emits page.content
    // and tells the item's owner).
    await derivePage(page.id, { force: true });
    return { ok: true };
  },
};
