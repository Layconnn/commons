import {
  columnTemplateKeys,
  requiredTemplateKey,
  templateText,
  type CreateDecisionInput,
  type DecisionByIdInput,
  type DecisionFilters,
  type DecisionRevisionsInput,
  type DecisionType,
  type DeleteDecisionInput,
  type EditDecisionInput,
  type FinalizeDecisionInput,
  type ListDecisionsInput,
  type ReplacementCandidatesInput,
  type SupersedeDecisionInput,
} from "@repo/validators/decision";
import { REVIEW_WAIT_DAYS } from "@repo/validators/decision-insights";
import { Prisma } from "../../app/generated/prisma/client";

import { prisma, prismaTx } from "../db/prisma";
import { currentVia } from "../enterprise/actor-context";
import { authoritySummary, authorityTeam } from "../permissions/authority";
import { capabilityAuthority, requireCapability } from "../enterprise/capabilities";
import { fullMemberWhere, hasFullMember } from "../enterprise/membership";
import { assertActiveTeam } from "../enterprise/teams";
import { guestDecisionAccess } from "../guests/guest-access";
import { AppError } from "../errors/app-error";
import { normalizeMatrix, readMatrix, summarizeMatrix } from "../../lib/options-matrix";
import { toPaginatedResult } from "../../src/common/utils/pagination";
import { recordActivity } from "./activity.service";
import {
  actorLabel,
  addUtcDays,
  assertColumnsFitType,
  assertRequiredField,
  assertTemplateFields,
  futureDay,
  hash,
  jsonOrNull,
  lockDecision,
  normalizeTemplateFields,
  OUTCOME_REVIEW_DEFAULT_DAYS,
  readTemplateFields,
  requireMutationMember,
  requireOwnerCandidate,
  revisionSnapshot,
  startOfUtcDay,
  type Tx,
} from "./decision-record";
import { canReadConversation } from "./conversation.access";
import { attachmentService, attachmentsSelect, newUploadIds } from "./files/attachment.service";
import { resetReviewsAfterEdit, reviewGate, summarizeReviews } from "./decision-review.service";
import { notificationService } from "./notification.service";
import { notifyQuestionAnswered } from "./question.service";
import { conversationSourceFor, isPublicPollSource, pageSourceFor, resolveDecisionSource } from "./decision.sources";
import { emitConversation } from "../realtime/audience";
import { afterDecisionFromPage } from "../pages/after-decision";
import { DECIDED_NO_PLAN_DAYS } from "../../lib/work/limits";
import { nextDecisionNumber } from "../work/numbering";
import { recomputeDelivery } from "../work/delivery";
import { recordWorkEvent } from "../work/events";
import { canReadPage } from "../pages/page.access";
import { emitPage } from "../pages/page-live";
import { captureError } from "../observability/sentry";
import { entriesForSave, givenAnswers, noticeSelect, noticeViews, reasonPremise, saveReasons, syncNotices } from "../premises/writing";
import { premiseRefSelect } from "../premises/register";
import { assertCanDeleteDecision, assertCanSteward } from "./workspace.permissions";
import { draftTokenMatches } from "../ai/draft-token";
import { afterDecisionChecked, type AfterCheck } from "../intelligence/check-store";

const decisionSelect = {
  id: true,
  workspaceId: true,
  // Enterprise (H7 FR-12, FR-18, FR-39).
  teamId: true,
  finalizedAuthority: true,
  createdVia: true,
  sourceDiscussionId: true,
  sourceDiscussionTitle: true,
  createdById: true,
  createdByLabel: true,
  question: true,
  outcome: true,
  rationale: true,
  alternatives: true,
  followUp: true,
  attachments: attachmentsSelect,
  status: true,
  version: true,
  decidedAt: true,
  supersededAt: true,
  createdAt: true,
  updatedAt: true,
  // Signature depth (H2 TDD, Data model).
  type: true,
  templateFields: true,
  optionsMatrix: true,
  confidence: true,
  reversibility: true,
  ownerId: true,
  owner: { select: { id: true, name: true, username: true } },
  revisitAt: true,
  outcomeReviewAt: true,
  sourceCommentId: true,
  sourceQuote: true,
  // Real time (H3 FR-26, FR-39).
  sourceMessageId: true,
  sourceConversationId: true,
  sourcePollId: true,
  // Knowledge (H4 FR-30).
  sourcePageId: true,
  sourcePageBlockId: true,
  // Work (H5 FR-71): "Decision 7" on the record.
  number: true,
  // Intelligence (H6 FR-35): the "AI-assisted draft" badge.
  aiAssisted: true,
} as const;

const revisionSelect = {
  id: true,
  decisionId: true,
  version: true,
  action: true,
  actorUserId: true,
  actorLabel: true,
  reason: true,
  question: true,
  outcome: true,
  rationale: true,
  alternatives: true,
  followUp: true,
  status: true,
  overrideReason: true,
  fileNames: true,
  createdAt: true,
  type: true,
  templateFields: true,
  optionsMatrix: true,
  confidence: true,
  reversibility: true,
  ownerId: true,
  ownerLabel: true,
  assumptions: true,
  revisitAt: true,
  outcomeReviewAt: true,
} as const;

const linkedDecisionSelect = { id: true, question: true, status: true, version: true, deletedAt: true } as const;

// A record as a guest sees it: no discussion, reply, team or poll behind it,
// and a message's or page's source (with its quote) only when they can open it.
async function withoutUnshared<T extends {
  sourceDiscussionId: string | null; sourceDiscussionTitle: string; sourceCommentId: string | null; sourceQuote: string | null;
  sourceConversationId: string | null; sourceMessageId: string | null; sourcePollId: string | null; sourcePageId: string | null; sourcePageBlockId: string | null;
  teamId: string | null; finalizedAuthority: string | null;
}>(userId: string, record: T): Promise<T> {
  const [conversation, page] = await Promise.all([
    record.sourceConversationId ? canReadConversation(prismaTx, userId, record.sourceConversationId, { guests: true }) : false,
    record.sourcePageId ? canReadPage(prismaTx, userId, record.sourcePageId, { guests: true }) : false,
  ]);
  return {
    ...record,
    sourceDiscussionId: null,
    sourceDiscussionTitle: conversation || page ? record.sourceDiscussionTitle : "",
    sourceCommentId: null,
    sourceQuote: conversation || page ? record.sourceQuote : null,
    sourceConversationId: conversation ? record.sourceConversationId : null,
    sourceMessageId: conversation ? record.sourceMessageId : null,
    sourcePollId: null,
    sourcePageId: page ? record.sourcePageId : null,
    sourcePageBlockId: page ? record.sourcePageBlockId : null,
    teamId: null,
    finalizedAuthority: null,
  };
}

// The owner as lists and the record show them; the stored id stays for checks.
function withOwner<T extends { owner: { id: string; name: string | null; username: string } | null }>(record: T) {
  const { owner, ...rest } = record;
  return { ...rest, owner: owner ? { id: owner.id, label: actorLabel(owner) } : null };
}

// A full member (a guest is refused like a non-member, H7 FR-2).
async function requireMember(db: Tx, workspaceId: string, userId: string) {
  const member = await db.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, userId),
    select: { role: true },
  });
  if (!member) throw new AppError("NOT_FOUND", "Decision not found.");
  return member.role;
}

function creationFingerprint(input: CreateDecisionInput) {
  const base = [
    input.workspaceId,
    input.sourceDiscussionId,
    input.question,
    input.outcome ?? null,
    input.rationale ?? null,
    input.alternatives ?? null,
    input.followUp ?? null,
  ];
  // Signature depth fields join the fingerprint only when used, so creation
  // keys recorded before them still replay.
  const depth = [
    input.type ?? null, input.templateFields ?? null, input.optionsMatrix ?? null, input.confidence ?? null,
    input.reversibility ?? null, input.ownerId ?? null, input.revisitAt ?? null, input.outcomeReviewAt ?? null,
    input.sourceCommentId ?? null, input.sourceQuote ?? null,
    // Real time sources (H3) join the same way.
    input.sourceMessageId ?? null, input.sourcePollId ?? null,
  ];
  // Knowledge sources (H4) join only when used, so earlier keys still replay.
  if (input.sourcePageId) depth.push(input.sourcePageId, input.sourcePageBlockId ?? null);
  // Public Premises: the reasons and answers join the same way.
  if (input.reasons?.length || input.premiseAnswers?.length) depth.push(JSON.stringify([input.reasons ?? [], input.premiseAnswers ?? []]));
  return hash(depth.some((value) => value !== null) ? [...base, ...depth] : base);
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The where clause for the shared filters (FR-34) and health slices (FR-35).
// "Due" is today or earlier in UTC; the reminder job uses the owner's zone.
export function decisionFilterWhere(filters: DecisionFilters, now = new Date()): Prisma.DecisionWhereInput[] {
  const today = startOfUtcDay(now);
  const notReplaced = { status: { in: ["PROPOSED" as const, "DECIDED" as const] } };
  const where: Prisma.DecisionWhereInput[] = [];
  if (filters.type) where.push({ type: filters.type });
  if (filters.status) where.push({ status: filters.status });
  if (filters.confidence) where.push({ confidence: filters.confidence });
  if (filters.owner) where.push({ ownerId: filters.owner === "none" ? null : filters.owner });
  // The owning team (H7 FR-12).
  if (filters.team) where.push({ teamId: filters.team === "none" ? null : filters.team });
  switch (filters.health) {
    case "overdue-revisit": where.push({ revisitAt: { lte: today }, ...notReplaced }); break;
    case "waiting-review": where.push({ status: "PROPOSED", reviews: { some: { state: "PENDING", createdAt: { lt: addUtcDays(now, -REVIEW_WAIT_DAYS) } } } }); break;
    case "failed-assumption": where.push({ assumptions: { some: { state: "FAILED" } }, ...notReplaced }); break;
    case "outcome-due": where.push({ status: "DECIDED", outcomeReviewAt: { lte: today } }); break;
    case "no-owner": where.push({ ownerId: null, ...notReplaced }); break;
    // Work (H5 FR-24): decided over a week ago, not a Policy, and no task serves it.
    case "decided-no-plan": where.push({ status: "DECIDED", decidedAt: { lt: addUtcDays(now, -DECIDED_NO_PLAN_DAYS) }, type: { not: "POLICY" }, tasks: { none: {} } }); break;
    case undefined: break;
  }
  return where;
}

type TemplateState = {
  type: DecisionType;
  rationale: string | null;
  alternatives: string | null;
  followUp: string | null;
  templateFields: unknown;
};

// The type and template fields after an edit (FR-13 to FR-15). A new type
// keeps text under keys both types share; columns and keys the new type has
// no place for are cleared here (the previous revision keeps them).
function nextTemplate(current: TemplateState, input: EditDecisionInput) {
  const type = input.type ?? current.type;
  const typeChanged = type !== current.type;
  const fieldsGiven = input.templateFields !== undefined;
  assertTemplateFields(type, input.templateFields);
  assertColumnsFitType(type, input);
  const allowed = new Set<string>(columnTemplateKeys(type));
  const column = (key: "rationale" | "alternatives" | "followUp") => {
    if (!allowed.has(key)) return null;
    return input[key] !== undefined ? input[key] : current[key];
  };
  const templateFields = normalizeTemplateFields(type, fieldsGiven ? input.templateFields : readTemplateFields(current.templateFields));
  if (requiredTemplateKey(type) && (typeChanged || fieldsGiven)) assertRequiredField(type, templateFields);
  return {
    data: {
      type,
      rationale: column("rationale"),
      alternatives: column("alternatives"),
      followUp: column("followUp"),
      templateFields: jsonOrNull(templateFields),
      templateText: templateText(type, templateFields),
    },
  };
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export const decisionService = {
  async create(userId: string, input: CreateDecisionInput) {
    await requireMember(prisma, input.workspaceId, userId);
    // Proposing is a capability (H7 FR-17); promotions from a reply, a message
    // or a page come through here too.
    await requireCapability(input.workspaceId, userId, "PROPOSE_DECISION", "decision.create");
    const storedKey = hash([input.workspaceId, userId, input.idempotencyKey]);
    const fingerprint = creationFingerprint(input);

    const replay = async () => {
      const existing = await prisma.decision.findFirst({
        where: {
          idempotencyKey: storedKey,
          workspaceId: input.workspaceId,
          workspace: { members: hasFullMember(userId) },
        },
        select: { ...decisionSelect, creationPayloadHash: true, deletedAt: true },
      });
      if (!existing) return null;
      if (existing.workspaceId !== input.workspaceId || existing.createdById !== userId || existing.deletedAt) {
        throw new AppError("CONFLICT", "Creation key is already in use.");
      }
      if (existing.creationPayloadHash !== fingerprint) {
        throw new AppError("CONFLICT", "Creation key was used with different content.");
      }
      const { creationPayloadHash: _fingerprint, deletedAt: _deletedAt, ...result } = existing;
      void _fingerprint;
      void _deletedAt;
      return withOwner(result);
    };

    const existing = await replay();
    if (existing) return existing;
    // Signature depth fields (FR-13, FR-14, FR-17, FR-19 to FR-22).
    const type: DecisionType = input.type ?? "GENERAL";
    assertTemplateFields(type, input.templateFields);
    assertColumnsFitType(type, input);
    const templateFields = normalizeTemplateFields(type, input.templateFields);
    if (type !== "GENERAL") assertRequiredField(type, templateFields);
    const revisitAt = futureDay(input.revisitAt);
    const outcomeReviewAt = futureDay(input.outcomeReviewAt);
    const attachmentIds = await attachmentService.verifyUploads(userId, input.workspaceId, input.attachmentIds ?? []);
    // Intelligence (H6 FR-35): AI-assisted only with a draft token issued to
    // this member for this source within the hour; anything else is ignored.
    const aiAssisted = draftTokenMatches(input.aiDraftToken, userId, input);
    const entries = await entriesForSave();

    // A question answered by this proposal, so its asker hears after commit (FR-6).
    let answeredQuestion: { askerId: string | null; title: string; actorLabel: string } | null = null;
    // Conflict notices from the check dialog's choice, sent after commit (H6 FR-41).
    let afterCheck: AfterCheck | null = null;
    try {
      const result = await prisma.$transaction(async (tx) => {
        answeredQuestion = null;
        const role = await requireMutationMember(tx, input.workspaceId, userId);
        // A discussion (and comment), a message or a poll (decision.sources.ts).
        const [source, user] = await Promise.all([
          resolveDecisionSource(tx, userId, role, input),
          tx.user.findUnique({ where: { id: userId }, select: { name: true, username: true } }),
        ]);
        const { comment } = source;
        if (!user) throw new AppError("UNAUTHORIZED", "Authentication required.");
        if (input.ownerId && input.ownerId !== userId) await requireOwnerCandidate(tx, input.workspaceId, input.ownerId);
        const teamId = await assertActiveTeam(tx, input.workspaceId, input.teamId);
        // The next number in the workspace, in this transaction (work FR-71).
        const number = await nextDecisionNumber(tx, input.workspaceId);
        const created = await tx.decision.create({
          data: {
            workspaceId: input.workspaceId,
            number,
            sourceWorkspaceId: source.sourceWorkspaceId,
            sourceDiscussionId: source.sourceDiscussionId,
            sourceDiscussionTitle: source.sourceDiscussionTitle,
            createdById: userId,
            createdByLabel: actorLabel(user),
            question: input.question,
            outcome: input.outcome,
            rationale: input.rationale,
            alternatives: input.alternatives,
            followUp: input.followUp,
            idempotencyKey: storedKey,
            creationPayloadHash: fingerprint,
            type,
            templateFields: jsonOrNull(templateFields),
            templateText: templateText(type, templateFields),
            optionsMatrix: jsonOrNull(input.optionsMatrix ? normalizeMatrix(input.optionsMatrix) : null),
            confidence: input.confidence,
            reversibility: input.reversibility,
            ownerId: input.ownerId ?? userId,
            revisitAt,
            outcomeReviewAt,
            sourceCommentId: comment?.id,
            sourceQuote: source.quote,
            sourceMessageId: source.message?.id,
            sourceConversationId: source.sourceConversationId,
            sourcePollId: source.poll?.id,
            sourcePageId: source.page?.id,
            sourcePageBlockId: source.page?.blockId,
            aiAssisted,
            teamId: teamId ?? null,
            createdVia: currentVia().via,
          },
          select: decisionSelect,
        });
        if (attachmentIds.length) {
          await attachmentService.attach(tx, { userId, workspaceId: input.workspaceId, attachmentIds, target: { decisionId: created.id } });
          created.attachments = await tx.attachment.findMany({ where: { decisionId: created.id }, ...attachmentsSelect });
        }
        // What it rests on, and the facts in its text that are no longer true
        // (Public Premises FR-57 to FR-62, FR-68), for every way in.
        const place = { workspaceId: input.workspaceId, decisionId: created.id };
        if (input.reasons?.length) await saveReasons(tx, place, input.reasons);
        await syncNotices(tx, place, { actor: { userId, label: actorLabel(user) }, entries, answers: givenAnswers(input.premiseAnswers, input.reasons) });
        await tx.decisionRevision.create({
          data: {
            decisionId: created.id,
            version: created.version,
            action: "CREATE",
            actorUserId: userId,
            actorLabel: actorLabel(user),
            ...(await revisionSnapshot(tx, created.id)),
          },
        });
        await recordActivity(tx, {
          workspaceId: input.workspaceId,
          actorUserId: userId,
          actorLabel: actorLabel(user),
          // One event per action (FR-39): a promotion is the proposal. A
          // message promotion names no conversation, so a private source is
          // never revealed (H3 FR-26, FR-64).
          kind: comment ? "DECISION_PROMOTED_FROM_COMMENT" : source.message ? "DECISION_PROMOTED_FROM_MESSAGE" : source.page ? "DECISION_PROPOSED_FROM_PAGE" : "DECISION_PROPOSED",
          subjectType: "DECISION",
          subjectId: created.id,
          summary: {
            question: created.question, status: created.status, type,
            ...(source.sourceDiscussionId ? { discussionId: source.sourceDiscussionId } : {}),
            ...(comment ? { commentId: comment.id } : {}),
            // A page is named only when it is not private (H4 FR-30, NFR-2).
            ...(source.page && source.page.access !== "PRIVATE" ? { pageId: source.page.id, pageTitle: source.page.title || "Untitled" } : {}),
          },
        });
        // The page's "Decisions from this page" refreshes for its readers only.
        if (source.page) emitPage(source.page, "page.content", { x: created.id, by: userId });
        // A converted poll closes (H3 FR-39); its event goes to the workspace
        // only outside private conversations (FR-64).
        if (source.poll) {
          if (!source.poll.closedAt) {
            await tx.poll.updateMany({ where: { id: source.poll.id, closedAt: null }, data: { closedAt: new Date(), closedById: userId, closedByLabel: actorLabel(user) } });
          }
          if (isPublicPollSource(source)) {
            await recordActivity(tx, {
              workspaceId: input.workspaceId,
              actorUserId: userId,
              actorLabel: actorLabel(user),
              kind: "POLL_CONVERTED",
              subjectType: "POLL",
              subjectId: source.poll.id,
              summary: {
                decisionId: created.id, question: created.question,
                ...(source.conversation ? { conversationId: source.conversation.id, channel: source.conversation.name } : {}),
                ...(source.poll.discussionId ? { discussionId: source.poll.discussionId } : {}),
              },
            });
          } else if (source.conversation) {
            await emitConversation(source.conversation, { k: "poll.changed", p: source.poll.id, by: userId }, tx);
          }
        }
        // The promoted message's badge refreshes for its readers only (H3 TDD, Live updates).
        if (source.message && source.conversation) {
          await emitConversation(source.conversation, { k: "message.updated", c: source.message.id, by: userId }, tx);
        }
        // A question promoted to a decision is answered by it (FR-6).
        if (comment) {
          const asked = await tx.commentQuestion.findFirst({ where: { commentId: comment.id, answeredAt: null }, select: { askerId: true } });
          const answered = await tx.commentQuestion.updateMany({
            where: { commentId: comment.id, answeredAt: null },
            data: { answeredAt: new Date(), answerDecisionId: created.id, answerCommentId: null },
          });
          if (answered.count) {
            await recordActivity(tx, {
              workspaceId: input.workspaceId,
              actorUserId: userId,
              actorLabel: actorLabel(user),
              kind: "QUESTION_ANSWERED",
              subjectType: "QUESTION",
              subjectId: comment.id,
              summary: { discussionId: source.sourceDiscussionId, decisionId: created.id, question: created.question },
            });
            answeredQuestion = { askerId: asked?.askerId ?? null, title: source.sourceDiscussionTitle, actorLabel: actorLabel(user) };
          }
        }
        // Intelligence (H6 FR-37, FR-39): the check dialog's choice (row 6).
        afterCheck = await afterDecisionChecked(tx, created, input.check ?? null, { userId, label: actorLabel(user) });
        return withOwner(created);
      });
      // H4 slots (after commit): knowledge rows fill their own hook's body.
      if (result.sourcePageId) {
        // The embed after the source block (row 5); a failure never undoes the proposal.
        await afterDecisionFromPage({ id: result.id, workspaceId: result.workspaceId, sourcePageId: result.sourcePageId, sourcePageBlockId: result.sourcePageBlockId, createdById: result.createdById })
          .catch((error: unknown) => captureError(error, { area: "decision-from-page", decisionId: result.id }));
      }
      // /H4 slots
      await (afterCheck as AfterCheck | null)?.();
      const answered = answeredQuestion as { askerId: string | null; title: string; actorLabel: string } | null;
      if (answered && input.sourceCommentId && input.sourceDiscussionId) {
        await notifyQuestionAnswered({
          actorUserId: userId, actorLabel: answered.actorLabel, workspaceId: input.workspaceId, discussionId: input.sourceDiscussionId,
          commentId: input.sourceCommentId, askerId: answered.askerId, discussionTitle: answered.title,
          decision: { id: result.id, question: result.question },
        });
      }
      return result;
    } catch (error) {
      if (isUniqueViolation(error)) {
        const duplicate = await replay();
        if (duplicate) return duplicate;
        throw new AppError("CONFLICT", "Decision creation conflicted.");
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2003", "P2025"].includes(error.code)) {
        throw new AppError("NOT_FOUND", "Discussion not found.");
      }
      throw error;
    }
  },

  // guests: answer a guest too, through their grant (H7 FR-20). Only the
  // record page's read says so; every other caller stays members only.
  async getById(userId: string, input: DecisionByIdInput, options: { guests?: boolean } = {}) {
    const guest = options.guests ? await guestDecisionAccess(prismaTx, userId, input.decisionId) : null;
    const decision = await prisma.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null, ...(guest ? {} : { workspace: { members: hasFullMember(userId) } }) },
      select: {
        ...decisionSelect,
        predecessorLink: { select: { previousDecision: { select: linkedDecisionSelect } } },
        replacementLink: { select: { reason: true, authorizedByLabel: true, createdAt: true, replacementDecision: { select: linkedDecisionSelect } } },
        assumptions: { orderBy: { position: "asc" }, select: { id: true, text: true, state: true, note: true, checkedAt: true, acknowledgedAt: true, premise: { select: premiseRefSelect } } },
        // Public Premises (FR-62, FR-68).
        premiseNotices: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: noticeSelect },
        sourceComment: { select: { id: true, createdAt: true, author: { select: { name: true, username: true } } } },
      },
    });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    const { predecessorLink, replacementLink, sourceComment, ...full } = decision;
    const matrix = readMatrix(full.optionsMatrix);
    // A guest was given this decision, not what it came from or was replaced
    // by: those show only when they are shared with the guest too (H7 FR-20).
    const record = guest ? await withoutUnshared(userId, full) : full;
    const shown = async (linked: { id: string; deletedAt: Date | null } | undefined) => !guest || Boolean(linked && await guestDecisionAccess(prismaTx, userId, linked.id));
    const [previousShown, replacementShown] = await Promise.all([shown(predecessorLink?.previousDecision), shown(replacementLink?.replacementDecision)]);
    return {
      // The viewer is a guest: the page shows the record alone.
      viewerIsGuest: Boolean(guest),
      ...withOwner(record),
      // The team whose grant finalized it, for "(Architecture team grant)" (H7 FR-18).
      finalizedTeam: await authorityTeam(prismaTx, record.finalizedAuthority),
      assumptions: record.assumptions.map(({ premise, ...item }) => ({ ...item, premise: reasonPremise(premise) })),
      // A guest was given the record, not its members' answers about it.
      premiseNotices: guest ? [] : noticeViews(record.premiseNotices),
      templateFields: readTemplateFields(record.templateFields),
      // Totals are computed here, never taken from a client (FR-17).
      matrix: matrix ? summarizeMatrix(matrix) : null,
      // A promoted decision's source (FR-1 to FR-3): a quote without its
      // comment means the comment was deleted. Message sources are below.
      source: record.sourceQuote && !record.sourceConversationId && !record.sourcePageId ? {
        quote: record.sourceQuote,
        comment: sourceComment ? { id: sourceComment.id, createdAt: sourceComment.createdAt, authorLabel: actorLabel(sourceComment.author) } : null,
      } : null,
      // Real time (H3 FR-26, FR-39): a message or poll in a conversation links
      // only for people who can read it ("From a private conversation" otherwise).
      conversationSource: await conversationSourceFor(prisma, userId, record),
      pollSource: record.sourcePollId ? { pollId: record.sourcePollId } : null,
      // Knowledge (H4 FR-30): "From page <title>" only for the page's readers.
      pageSource: await pageSourceFor(prisma, userId, record),
      previousDecision: !previousShown || predecessorLink?.previousDecision.deletedAt ? null : predecessorLink?.previousDecision ?? null,
      replacementDecision: !replacementShown || replacementLink?.replacementDecision.deletedAt ? null : replacementLink?.replacementDecision ?? null,
      supersession: replacementLink && replacementShown ? {
        reason: replacementLink.reason,
        authorizedByLabel: replacementLink.authorizedByLabel,
        createdAt: replacementLink.createdAt,
      } : null,
    };
  },

  async replacementCandidates(userId: string, input: ReplacementCandidatesInput) {
    await requireMember(prisma, input.workspaceId, userId);
    const old = await prisma.decision.findFirst({
      where: { id: input.oldDecisionId, workspaceId: input.workspaceId, deletedAt: null, workspace: { members: hasFullMember(userId) } },
      select: { id: true, status: true, teamId: true, replacementLink: { select: { id: true } } },
    });
    // Replacing needs FINALIZE_DECISION (H7 FR-17), for this decision's team when the grant is scoped to it.
    const authority = await capabilityAuthority(prismaTx, input.workspaceId, userId, "FINALIZE_DECISION", { decisionTeamId: old?.teamId });
    if (!authority) throw new AppError("FORBIDDEN", "Only workspace managers can replace decisions.");
    if (!old) throw new AppError("NOT_FOUND", "Decision not found.");
    if (old.status !== "DECIDED" || old.replacementLink) throw new AppError("CONFLICT", "Only a current finalized decision can be replaced.");
    const rows = await prisma.decision.findMany({
      where: {
        workspaceId: input.workspaceId, deletedAt: null, status: "DECIDED",
        id: { not: input.oldDecisionId, ...(input.cursor ? { lt: input.cursor } : {}) },
        predecessorLink: null, replacementLink: null,
        workspace: { members: hasFullMember(userId) },
      },
      select: { id: true, question: true, outcome: true, sourceDiscussionTitle: true, version: true, decidedAt: true },
      orderBy: { id: "desc" },
      take: input.take + 1,
    });
    return toPaginatedResult(rows, input.take);
  },

  async replacementHistory(userId: string, input: DecisionByIdInput) {
    await this.getById(userId, input);
    const maxNodes = 20;
    const seen = new Set<string>([input.decisionId]);
    const before: string[] = [];
    const after: string[] = [];
    let cursor = input.decisionId;
    let cycleDetected = false;
    while (before.length < maxNodes - 1) {
      const link = await prisma.decisionSupersession.findUnique({
        where: { workspaceId_replacementDecisionId: { workspaceId: input.workspaceId, replacementDecisionId: cursor } },
        select: { previousDecisionId: true },
      });
      if (!link) break;
      if (seen.has(link.previousDecisionId)) { cycleDetected = true; break; }
      before.push(link.previousDecisionId); seen.add(link.previousDecisionId); cursor = link.previousDecisionId;
    }
    cursor = input.decisionId;
    while (before.length + after.length < maxNodes - 1) {
      const link = await prisma.decisionSupersession.findUnique({
        where: { workspaceId_previousDecisionId: { workspaceId: input.workspaceId, previousDecisionId: cursor } },
        select: { replacementDecisionId: true },
      });
      if (!link) break;
      if (seen.has(link.replacementDecisionId)) { cycleDetected = true; break; }
      after.push(link.replacementDecisionId); seen.add(link.replacementDecisionId); cursor = link.replacementDecisionId;
    }
    const ids = [...before.reverse(), input.decisionId, ...after];
    const [decisions, links] = await Promise.all([
      prisma.decision.findMany({ where: { id: { in: ids }, workspaceId: input.workspaceId, deletedAt: null, workspace: { members: hasFullMember(userId) } }, select: { id: true, question: true, status: true } }),
      prisma.decisionSupersession.findMany({ where: { workspaceId: input.workspaceId, previousDecisionId: { in: ids } }, select: { previousDecisionId: true, replacementDecisionId: true, reason: true, authorizedByLabel: true, createdAt: true } }),
    ]);
    const byId = new Map(decisions.map((item) => [item.id, item]));
    if (!byId.has(input.decisionId)) throw new AppError("NOT_FOUND", "Decision not found.");
    const byPrevious = new Map(links.map((link) => [link.previousDecisionId, link]));
    const items = ids.flatMap((id) => {
      const record = byId.get(id);
      if (!record) return [];
      const link = byPrevious.get(id);
      return [{ ...record, replacement: link && byId.has(link.replacementDecisionId) ? link : null }];
    });
    const last = items.at(-1);
    const hasMoreAfter = Boolean(last && byPrevious.get(last.id));
    const moreBefore = ids.length === maxNodes ? await prisma.decisionSupersession.findUnique({
      where: { workspaceId_replacementDecisionId: { workspaceId: input.workspaceId, replacementDecisionId: ids[0] } },
      select: { id: true },
    }) : null;
    const truncated = cycleDetected || Boolean(moreBefore) || hasMoreAfter;
    return { items, truncated, effectiveDecisionId: !truncated && last?.status === "DECIDED" ? last.id : null };
  },

  async listByWorkspace(userId: string, input: ListDecisionsInput) {
    await requireMember(prisma, input.workspaceId, userId);
    const rows = await prisma.decision.findMany({
      where: {
        workspaceId: input.workspaceId,
        deletedAt: null,
        workspace: { members: hasFullMember(userId) },
        id: input.cursor ? { lt: input.cursor } : undefined,
        // Type, owner, status, confidence and health filters (FR-16, FR-19, FR-34, FR-35).
        AND: [
          ...decisionFilterWhere(input),
          ...(input.waitingForMe ? [{ status: "PROPOSED" as const, reviews: { some: { reviewerId: userId, state: "PENDING" as const } } }] : []),
        ],
      },
      select: { ...decisionSelect, reviewRule: true, requiredApprovals: true, reviews: { select: { state: true, reviewerId: true } } },
      orderBy: { id: "desc" },
      take: input.take + 1,
    });
    // Each item carries its review progress, when it has reviewers.
    const items = rows.map(({ reviewRule, requiredApprovals, reviews, ...decision }) => ({
      ...withOwner(decision),
      templateFields: readTemplateFields(decision.templateFields),
      review: reviews.length ? {
        ...summarizeReviews({ reviewRule, requiredApprovals }, reviews),
        waitingForMe: reviews.some((review) => review.reviewerId === userId && review.state === "PENDING"),
      } : null,
    }));
    return toPaginatedResult(items, input.take);
  },

  async revisions(userId: string, input: DecisionRevisionsInput) {
    const decision = await prisma.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null, workspace: { members: hasFullMember(userId) } },
      select: { id: true },
    });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    const rows = await prisma.decisionRevision.findMany({
      where: {
        decisionId: decision.id,
        version: input.cursor ? { gt: input.cursor } : undefined,
        decision: { workspaceId: input.workspaceId, deletedAt: null, workspace: { members: hasFullMember(userId) } },
      },
      orderBy: { version: "asc" },
      select: revisionSelect,
      take: input.take + 1,
    });
    const items = rows.slice(0, input.take);
    return { items, nextCursor: rows.length > input.take ? items[items.length - 1]?.version ?? null : null };
  },

  async edit(userId: string, input: EditDecisionInput) {
    let askedAgain: string[] = [];
    let editorLabel = "";
    const target = { decisionId: input.decisionId };
    if (input.attachmentIds) {
      const member = await prisma.workspaceMember.findFirst({ where: fullMemberWhere(input.workspaceId, userId), select: { id: true } });
      if (!member) throw new AppError("NOT_FOUND", "Decision not found.");
      await attachmentService.verifyUploads(userId, input.workspaceId, await newUploadIds(target, input.attachmentIds));
    }
    const revisitAt = futureDay(input.revisitAt);
    const outcomeReviewAt = futureDay(input.outcomeReviewAt);
    const entries = await entriesForSave();
    const result = await prisma.$transaction(async (tx) => {
      const role = await requireMutationMember(tx, input.workspaceId, userId);
      await lockDecision(tx, input.workspaceId, input.decisionId);
      const current = await tx.decision.findFirst({
        where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
        select: {
          status: true, createdById: true, ownerId: true, version: true, question: true, outcome: true, rationale: true, alternatives: true, followUp: true,
          type: true, templateFields: true, optionsMatrix: true,
        },
      });
      if (!current) throw new AppError("NOT_FOUND", "Decision not found.");
      if (current.status !== "PROPOSED") throw new AppError("CONFLICT", "Finalized decisions cannot be edited.");
      // Stewards edit proposals: the creator, the owner or a manager (FRD, Permissions).
      assertCanSteward(role, current, userId);
      if (current.version !== input.expectedVersion) throw new AppError("CONFLICT", "Decision changed. Reload and try again.");
      const fields = nextTemplate(current, input);
      if (input.ownerId && input.ownerId !== current.ownerId) await requireOwnerCandidate(tx, input.workspaceId, input.ownerId);
      // The owning team (H7 FR-12): an active team of the workspace, or none.
      const teamId = await assertActiveTeam(tx, input.workspaceId, input.teamId);
      const files = input.attachmentIds
        ? await attachmentService.sync(tx, { userId, workspaceId: input.workspaceId, target, desired: input.attachmentIds })
        : null;
      const filesChanged = Boolean(files && (files.added || files.removed || files.reordered));
      const updatedCount = await tx.decision.updateMany({
        where: { id: input.decisionId, workspaceId: input.workspaceId, status: "PROPOSED", deletedAt: null, version: input.expectedVersion },
        data: {
          question: input.question,
          outcome: input.outcome,
          ...fields.data,
          optionsMatrix: input.optionsMatrix === undefined ? undefined : jsonOrNull(input.optionsMatrix ? normalizeMatrix(input.optionsMatrix) : null),
          confidence: input.confidence,
          reversibility: input.reversibility,
          ownerId: input.ownerId,
          revisitAt,
          outcomeReviewAt,
          teamId,
          version: { increment: 1 },
        },
      });
      if (updatedCount.count !== 1) throw new AppError("CONFLICT", "Decision changed. Reload and try again.");
      const [updatedRecord, user] = await Promise.all([
        tx.decision.findUniqueOrThrow({ where: { id: input.decisionId }, select: decisionSelect }),
        tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } }),
      ]);
      const updated = withOwner(updatedRecord);
      // Public Premises: reasons left out are removed, and one sent without a
      // premise is not linked. The text may have changed, so it is checked again.
      const place = { workspaceId: input.workspaceId, decisionId: updated.id };
      const reasons = input.reasons?.map((reason) => ({ ...reason, premise: reason.premise ?? null }));
      const { unlinked } = reasons ? await saveReasons(tx, place, reasons) : { unlinked: [] };
      await syncNotices(tx, place, { actor: { userId, label: actorLabel(user) }, entries, answers: givenAnswers(input.premiseAnswers, reasons), unlinked });
      await tx.decisionRevision.create({
        data: {
          decisionId: updated.id,
          version: updated.version,
          action: "EDIT",
          actorUserId: userId,
          actorLabel: actorLabel(user),
          ...(await revisionSnapshot(tx, updated.id)),
        },
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        actorLabel: actorLabel(user),
        kind: "DECISION_EDITED",
        subjectType: "DECISION",
        subjectId: updated.id,
        summary: { question: updated.question, status: updated.status, ...(files && (files.added || files.removed) ? { filesAdded: files.added, filesRemoved: files.removed } : {}) },
      });
      // Approvals refer to what the proposal said, files included; changing it
      // asks again (decision reviews FR-6).
      // The type, its fields and the matrix are part of what it says (H2).
      const changed = filesChanged
        || (["question", "outcome", "rationale", "alternatives", "type"] as const).some((field) => current[field] !== updated[field])
        || !sameJson(current.templateFields, updatedRecord.templateFields)
        || !sameJson(current.optionsMatrix, updatedRecord.optionsMatrix);
      if (changed) {
        const reset = await resetReviewsAfterEdit(tx, { workspaceId: input.workspaceId, decision: updated, actor: { userId, label: actorLabel(user) } });
        askedAgain = reset.flatMap((review) => (review.reviewerId ? [review.reviewerId] : []));
        editorLabel = actorLabel(user);
      }
      return updated;
    });
    await notificationService.enqueueDecisionReview({
      actorUserId: userId, workspaceId: input.workspaceId, decisionId: result.id, question: result.question,
      type: "REVIEW_REQUESTED", recipientUserIds: askedAgain,
      message: `${editorLabel} changed “${result.question}” since you reviewed it. Please review it again.`,
    });
    return result;
  },

  async finalize(userId: string, input: FinalizeDecisionInput) {
    // Conflict notices from the check dialog's choice, sent after commit (H6 FR-41).
    let afterCheck: AfterCheck | null = null;
    const entries = await entriesForSave();
    const finalized = await prisma.$transaction(async (tx) => {
      await requireMutationMember(tx, input.workspaceId, userId);
      await lockDecision(tx, input.workspaceId, input.decisionId);
      const current = await tx.decision.findFirst({
        where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
        select: { status: true, outcome: true, rationale: true, version: true, reviewRule: true, requiredApprovals: true, type: true, templateFields: true, outcomeReviewAt: true, teamId: true },
      });
      if (!current) throw new AppError("NOT_FOUND", "Decision not found.");
      // FINALIZE_DECISION (H7 FR-17, FR-18): by role, a person grant, or a team
      // grant (for this decision's team when scoped); the authority is stored.
      const authority = await capabilityAuthority(tx, input.workspaceId, userId, "FINALIZE_DECISION", { decisionTeamId: current.teamId });
      if (!authority) throw new AppError("FORBIDDEN", "Only a workspace manager can finalize decisions.");
      if (current.status !== "PROPOSED") throw new AppError("CONFLICT", "Only proposals can be finalized.");
      if (current.version !== input.expectedVersion) throw new AppError("CONFLICT", "Decision changed. Reload and try again.");
      // A General decision needs its rationale; other types need their
      // required template field instead (FR-14).
      if (current.type === "GENERAL" && (!current.outcome?.trim() || !current.rationale?.trim())) {
        throw new AppError("BAD_REQUEST", "Outcome and rationale are required before finalization.");
      }
      if (current.type !== "GENERAL") {
        if (!current.outcome?.trim()) throw new AppError("BAD_REQUEST", "An outcome is required before finalization.");
        assertRequiredField(current.type, readTemplateFields(current.templateFields));
      }
      // The review rule must be met, unless a manager finalizes anyway with a reason (FR-9).
      const gate = await reviewGate(tx, input.decisionId, current);
      const overrideReason = gate.met ? null : input.overrideReason ?? null;
      if (!gate.met && !overrideReason) throw new AppError("CONFLICT", gate.message);
      const now = new Date();
      // The outcome review date (FR-26): as chosen now, or while proposed, or 90 days on.
      const outcomeReviewAt = input.outcomeReviewAt !== undefined
        ? futureDay(input.outcomeReviewAt, now)
        : current.outcomeReviewAt ?? addUtcDays(startOfUtcDay(now), OUTCOME_REVIEW_DEFAULT_DAYS);
      const updatedCount = await tx.decision.updateMany({
        where: { id: input.decisionId, workspaceId: input.workspaceId, status: "PROPOSED", deletedAt: null, version: input.expectedVersion },
        data: { status: "DECIDED", decidedAt: now, outcomeReviewAt, finalizedAuthority: authority, version: { increment: 1 } },
      });
      if (updatedCount.count !== 1) throw new AppError("CONFLICT", "Decision changed. Reload and try again.");
      const [updatedRecord, user] = await Promise.all([
        tx.decision.findUniqueOrThrow({ where: { id: input.decisionId }, select: decisionSelect }),
        tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } }),
      ]);
      const updated = withOwner(updatedRecord);
      // A fact that changed since the proposal stays on the record as an open
      // notice; it never stops the decision (Public Premises FR-61, FR-69).
      await syncNotices(tx, { workspaceId: input.workspaceId, decisionId: updated.id }, { actor: { userId, label: actorLabel(user) }, entries });
      await tx.decisionRevision.create({
        data: {
          decisionId: updated.id,
          version: updated.version,
          action: "FINALIZE",
          actorUserId: userId,
          actorLabel: actorLabel(user),
          overrideReason,
          ...(await revisionSnapshot(tx, updated.id)),
        },
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        actorLabel: actorLabel(user),
        kind: "DECISION_FINALIZED",
        subjectType: "DECISION",
        subjectId: updated.id,
        summary: { question: updated.question, status: updated.status, ...(await authoritySummary(tx, authority)), ...(overrideReason ? { overrideReason, waitingFor: gate.waitingFor } : {}) },
      });
      // Work (H5 FR-23, FR-63): rules react to the decision; tasks done before
      // it was decided may make it delivered now.
      const actor = { kind: "member" as const, userId, label: actorLabel(user) };
      await recordWorkEvent(tx, { workspaceId: input.workspaceId, kind: "DECISION_FINALIZED", decisionId: updated.id, actor });
      await recomputeDelivery(tx, updated.id, actor);
      // Intelligence (H6 FR-37, FR-39, FR-41): the check dialog's choice (row 6).
      afterCheck = await afterDecisionChecked(tx, updated, input.check ?? null, { userId, label: actorLabel(user) });
      return updated;
    });
    await (afterCheck as AfterCheck | null)?.();
    return finalized;
  },

  async supersede(userId: string, input: SupersedeDecisionInput) {
    if (input.oldDecisionId === input.replacementDecisionId) throw new AppError("BAD_REQUEST", "A decision cannot replace itself.");
    try {
      return await prisma.$transaction(async (tx) => {
        await requireMutationMember(tx, input.workspaceId, userId);
        // Replacing needs FINALIZE_DECISION (H7 FR-17, FR-18), for the old
        // decision's team when the grant is scoped to it.
        const owning = await tx.decision.findFirst({ where: { id: input.oldDecisionId, workspaceId: input.workspaceId }, select: { teamId: true } });
        const authority = await capabilityAuthority(tx, input.workspaceId, userId, "FINALIZE_DECISION", { decisionTeamId: owning?.teamId });
        if (!authority) throw new AppError("FORBIDDEN", "Only workspace managers can replace decisions.");
        // Lock both rows in a deterministic order across API processes. The
        // version predicates below remain the final optimistic concurrency gate.
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Decision"
          WHERE "workspaceId" = ${input.workspaceId}
            AND "id" IN (${input.oldDecisionId}, ${input.replacementDecisionId})
            AND "deletedAt" IS NULL
          ORDER BY "id" FOR UPDATE
        `;
        if (locked.length !== 2) throw new AppError("NOT_FOUND", "Decision not found.");
        const records = await tx.decision.findMany({
          where: { workspaceId: input.workspaceId, id: { in: [input.oldDecisionId, input.replacementDecisionId] }, deletedAt: null },
          select: { ...decisionSelect, predecessorLink: { select: { id: true } }, replacementLink: { select: { id: true } } },
        });
        const old = records.find((item) => item.id === input.oldDecisionId);
        const replacement = records.find((item) => item.id === input.replacementDecisionId);
        if (!old || !replacement) throw new AppError("NOT_FOUND", "Decision not found.");
        if (old.version !== input.expectedOldVersion || replacement.version !== input.expectedReplacementVersion) {
          throw new AppError("CONFLICT", "A decision changed. Review both records and try again.");
        }
        if (old.status !== "DECIDED" || old.replacementLink || replacement.status !== "DECIDED" || replacement.predecessorLink || replacement.replacementLink) {
          throw new AppError("CONFLICT", "These decisions can no longer be linked in a linear replacement history.");
        }
        const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
        if (!user) throw new AppError("UNAUTHORIZED", "Authentication required.");
        const label = actorLabel(user);
        const now = new Date();
        const oldUpdate = await tx.decision.updateMany({
          where: { id: old.id, workspaceId: input.workspaceId, status: "DECIDED", deletedAt: null, version: input.expectedOldVersion },
          data: { status: "SUPERSEDED", supersededAt: now, version: { increment: 1 } },
        });
        const replacementUpdate = await tx.decision.updateMany({
          where: { id: replacement.id, workspaceId: input.workspaceId, status: "DECIDED", deletedAt: null, version: input.expectedReplacementVersion },
          data: { version: { increment: 1 } },
        });
        if (oldUpdate.count !== 1 || replacementUpdate.count !== 1) throw new AppError("CONFLICT", "A decision changed. Review both records and try again.");
        const link = await tx.decisionSupersession.create({
          data: { workspaceId: input.workspaceId, previousDecisionId: old.id, replacementDecisionId: replacement.id, reason: input.reason, authorizedById: userId, authorizedByLabel: label, createdAt: now },
        });
        await tx.decisionRevision.createMany({ data: [
          { decisionId: old.id, version: old.version + 1, action: "SUPERSEDE", actorUserId: userId, actorLabel: label, reason: input.reason, ...(await revisionSnapshot(tx, old.id)), createdAt: now },
          { decisionId: replacement.id, version: replacement.version + 1, action: "SUPERSEDE", actorUserId: userId, actorLabel: label, reason: input.reason, ...(await revisionSnapshot(tx, replacement.id)), createdAt: now },
        ] });
        await recordActivity(tx, {
          workspaceId: input.workspaceId,
          actorUserId: userId,
          actorLabel: label,
          kind: "DECISION_SUPERSEDED",
          subjectType: "DECISION",
          subjectId: old.id,
          summary: { question: old.question, replacementDecisionId: replacement.id, replacementQuestion: replacement.question, ...(await authoritySummary(tx, authority)) },
        });
        // Work (H5 FR-63): rules react; the old decision keeps its delivery state.
        await recordWorkEvent(tx, {
          workspaceId: input.workspaceId, kind: "DECISION_SUPERSEDED", decisionId: old.id,
          actor: { kind: "member", userId, label }, payload: { replacementDecisionId: replacement.id },
        });
        return { oldDecisionId: old.id, replacementDecisionId: replacement.id, supersessionId: link.id };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) {
        throw new AppError("CONFLICT", "A decision changed. Review both records and try again.");
      }
      throw error;
    }
  },

  async softDelete(userId: string, input: DeleteDecisionInput) {
    return prisma.$transaction(async (tx) => {
      const role = await requireMutationMember(tx, input.workspaceId, userId);
      // Lock the row so a concurrent supersession or edit is ordered against
      // the deletion; the version predicate below is the final gate.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Decision"
        WHERE "workspaceId" = ${input.workspaceId} AND "id" = ${input.decisionId} AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      if (!locked[0]) throw new AppError("NOT_FOUND", "Decision not found.");
      const current = await tx.decision.findUniqueOrThrow({
        where: { id: input.decisionId },
        select: { ...decisionSelect, predecessorLink: { select: { id: true } }, replacementLink: { select: { id: true } } },
      });
      assertCanDeleteDecision(role, current.createdById === userId, current.status);
      if (current.version !== input.expectedVersion) throw new AppError("CONFLICT", "Decision changed. Reload and try again.");
      if (current.predecessorLink || current.replacementLink) {
        throw new AppError("CONFLICT", "Decisions in a replacement history cannot be deleted.");
      }
      const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
      if (!user) throw new AppError("UNAUTHORIZED", "Authentication required.");
      const updatedCount = await tx.decision.updateMany({
        where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null, version: input.expectedVersion },
        data: { deletedAt: new Date(), deletedById: userId, version: { increment: 1 } },
      });
      if (updatedCount.count !== 1) throw new AppError("CONFLICT", "Decision changed. Reload and try again.");
      await tx.decisionRevision.create({
        data: {
          decisionId: current.id,
          version: current.version + 1,
          action: "SOFT_DELETE",
          actorUserId: userId,
          actorLabel: actorLabel(user),
          ...(await revisionSnapshot(tx, current.id)),
        },
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        actorLabel: actorLabel(user),
        kind: "DECISION_DELETED",
        subjectType: "DECISION",
        subjectId: current.id,
        summary: { question: current.question, status: current.status },
      });
      return { id: current.id, workspaceId: input.workspaceId };
    });
  },
};
