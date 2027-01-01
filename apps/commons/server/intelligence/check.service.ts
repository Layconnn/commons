import {
  checkOutputSchema,
  type CheckDecisionInput,
  type CheckDraftInput,
  type CheckDraftResult,
  type CheckOutput,
  type CheckVerdict,
  type CheckVerdictView,
  type DecisionChecksView,
  type DismissCheckInput,
  type ListChecksInput,
  type SimilarDecision,
  type SimilarDecisionsInput,
} from "@repo/validators/intelligence";
import type { DecisionType } from "@repo/validators/decision";
import type { Prisma } from "../../app/generated/prisma/client";

import { CARD_REASON_CHARS, CHECK_CHOICE_TTL_MS, CHECK_TIMEOUT_MS, SOURCE_CHARS } from "../../lib/ai/limits";
import { byVerdict } from "../../lib/intelligence/checks";
import { normalizeInput, sha256, sourceHash, writeCache } from "../ai/cache";
import { trimPack } from "../ai/retrieve";
import { runAi } from "../ai/run";
import { decisionSource, loadDecisionCards, sourceViews, toSourceRef, type DecisionCard, type Source } from "../ai/sources";
import { aiContext, requireAiReady } from "../ai/state";
import { prisma, prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { lockDecision, requireMutationMember } from "../services/decision-record";
import { canSteward } from "../services/workspace.permissions";
import { CHECK_INSTRUCTIONS, checkPrompt } from "./prompts/check";
import { CHECK_CANDIDATES, SIMILAR_SHOWN, similarDecisions, type SimilarRow } from "./similar";
import { fullMemberWhere } from "../enterprise/membership";

// Duplicate and contradiction checks (H6 TDD, Features, row 6; FRD FR-36 to
// FR-42). A check sends the decision being proposed or finalized as S1 and
// up to eight similar decisions (plus the ones it links to) as S2 onwards,
// and keeps one verdict per candidate that is in the pack. Model output is
// shared between members (decisions are workspace-visible), cached by the
// decision's text and the candidates' versions. What a member may act on is
// a short-lived ticket: the verdicts, bound to them, the workspace and the
// decision's question, which decisionService.create and finalize apply
// through afterDecisionChecked (check-store.ts).

type Db = Prisma.TransactionClient;

// Candidates and S1 fit the schema's twelve verdicts.
const MAX_CANDIDATES = 11;
// A draft has no row yet: a fixed ref keeps its cache key on its text alone.
export const DRAFT_REF = "draft";
const EPOCH = new Date(0);

// "self" stands for the checked decision in a ticket's citations.
export const SELF = "self";

export type TicketVerdict = {
  candidateId: string;
  candidateVersion: number;
  verdict: CheckVerdict;
  reason: string;
  // Decision ids the verdict cites; SELF for the checked decision.
  cites: string[];
};

export type CheckTicket = {
  kind: "check-ticket";
  // The saved decision checked (finalize, check again), or null for a draft.
  decisionId: string | null;
  questionHash: string;
  candidates: number;
  verdicts: TicketVerdict[];
};

export type CheckSubject = {
  decisionId: string | null;
  question: string;
  outcome?: string | null;
  rationale?: string | null;
  type: DecisionType;
};

export const questionHash = (question: string) => sha256(normalizeInput(question));

export function isCheckTicket(value: unknown): value is CheckTicket {
  const ticket = value as CheckTicket | null;
  return ticket !== null && typeof ticket === "object" && ticket.kind === "check-ticket" && Array.isArray(ticket.verdicts) && typeof ticket.questionHash === "string";
}

const clip = (text: string | null | undefined, max: number) => {
  const flat = text?.trim();
  if (!flat) return null;
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

// The draft as a card, so the model reads it like every other decision.
function draftCard(workspaceId: string, subject: CheckSubject): DecisionCard {
  return {
    id: DRAFT_REF, workspaceId, number: null, question: subject.question, type: subject.type, status: "PROPOSED", owner: null, approvedBy: [],
    decidedAt: null, outcome: clip(subject.outcome, CARD_REASON_CHARS), reason: clip(subject.rationale, CARD_REASON_CHARS), alternatives: null,
    confidence: null, reversibility: null, revisitAt: null, dissentCount: 0, dissents: [], replacedBy: null, replaces: null, conflictsWith: [],
    aiAssisted: false, createdAt: EPOCH, updatedAt: EPOCH,
  };
}

async function requireMember(db: Db, workspaceId: string, userId: string) {
  const member = await db.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, userId), select: { role: true } });
  if (!member) throw new AppError("NOT_FOUND", "Decision not found.");
  return member.role;
}

// The top eight similar decisions over question, outcome and rationale, plus
// the decisions a saved one links to (FR-37).
async function candidateIds(db: Db, workspaceId: string, subject: CheckSubject): Promise<string[]> {
  const similar = await similarDecisions(db, {
    workspaceId, question: subject.question, outcome: subject.outcome, rationale: subject.rationale, excludeId: subject.decisionId, limit: CHECK_CANDIDATES,
  });
  const ids = similar.map((row) => row.id);
  if (subject.decisionId) {
    const links = await db.decisionLink.findMany({
      where: { workspaceId, OR: [{ fromId: subject.decisionId }, { toId: subject.decisionId }] },
      select: { fromId: true, toId: true }, orderBy: { createdAt: "asc" }, take: MAX_CANDIDATES,
    });
    for (const link of links) ids.push(link.fromId === subject.decisionId ? link.toId : link.fromId);
  }
  return [...new Set(ids)].filter((id) => id !== subject.decisionId).slice(0, MAX_CANDIDATES);
}

export type CheckRun = {
  pack: Source[];
  cards: Map<string, DecisionCard>;
  candidates: number;
  verdicts: TicketVerdict[];
  usageId: string | null;
};

// Verdicts for candidates in the pack only (FR-12), one each; a replaced
// candidate is at most RELATED (FR-38).
export function keepVerdicts(output: CheckOutput, pack: Pick<Source, "id" | "refId" | "card">[]): TicketVerdict[] {
  const byId = new Map(pack.map((source) => [source.id, source]));
  const self = pack[0]?.id;
  const seen = new Set<string>();
  const kept: TicketVerdict[] = [];
  for (const item of output.verdicts) {
    const source = byId.get(item.candidate);
    if (!source || source.id === self || !source.card || seen.has(source.refId)) continue;
    seen.add(source.refId);
    const replaced = source.card.status === "SUPERSEDED";
    const verdict: CheckVerdict = replaced && (item.verdict === "DUPLICATE" || item.verdict === "CONTRADICTS") ? "RELATED" : item.verdict;
    const cites = [...new Set(item.sources.map((id) => (id === self ? SELF : byId.get(id)?.refId)).filter((id): id is string => Boolean(id)))];
    kept.push({ candidateId: source.refId, candidateVersion: 0, verdict, reason: item.reason.trim().slice(0, 240), cites });
  }
  return kept;
}

// One check (FR-37): candidates, one model call through runAi, verdicts.
export async function runCheck(db: Db, userId: string, workspaceId: string, subject: CheckSubject, now = new Date()): Promise<CheckRun> {
  const ids = await candidateIds(db, workspaceId, subject);
  const cards = await loadDecisionCards(db, subject.decisionId ? [subject.decisionId, ...ids] : ids);
  const self = subject.decisionId ? cards.get(subject.decisionId) : draftCard(workspaceId, subject);
  if (!self) throw new AppError("NOT_FOUND", "Decision not found.");
  const candidates = ids.map((id) => cards.get(id)).filter((card): card is DecisionCard => Boolean(card && card.workspaceId === workspaceId));
  if (!candidates.length) return { pack: [], cards, candidates: 0, verdicts: [], usageId: null };
  const selfSource = { ...decisionSource(self), ...(subject.decisionId ? {} : { title: "This proposal", href: `/workspace/${encodeURIComponent(workspaceId)}/decisions` }) };
  const pack = trimPack([selfSource, ...candidates.map(decisionSource)], SOURCE_CHARS.CHECK, MAX_CANDIDATES + 1);
  if (pack.length < 2 || pack[0]!.refId !== self.id) return { pack: [], cards, candidates: 0, verdicts: [], usageId: null };
  const versions = await db.decision.findMany({ where: { id: { in: pack.slice(1).map((source) => source.refId) } }, select: { id: true, version: true } });
  const versionOf = new Map(versions.map((row) => [row.id, row.version]));
  const result = await runAi({
    feature: "CHECK",
    db,
    viewer: { userId },
    workspaceId,
    schema: checkOutputSchema,
    system: CHECK_INSTRUCTIONS,
    buildPrompt: checkPrompt,
    sources: pack,
    // The decision's words and the candidates' versions (FR-16).
    cacheKeyParts: [sha256(normalizeInput([subject.question, subject.outcome ?? "", subject.rationale ?? "", subject.type].join("\n"))), pack.slice(1).map((source) => `${source.refId}:${versionOf.get(source.refId) ?? 0}`)],
    shared: true,
    timeoutMs: CHECK_TIMEOUT_MS,
    citedElements: ["verdicts[]"],
    now,
  });
  // Nothing cited: a check that found nothing to say about the candidates.
  const verdicts = result.status === "ok" ? keepVerdicts(result.output, pack) : [];
  for (const verdict of verdicts) verdict.candidateVersion = versionOf.get(verdict.candidateId) ?? 0;
  return { pack, cards, candidates: pack.length - 1, verdicts, usageId: result.usageId };
}

// The candidate as the dialog and panel show it: from the database, never model text.
export function candidateView(card: DecisionCard, href: string): CheckVerdictView["candidate"] {
  return {
    id: card.id, number: card.number, question: card.question, status: card.status, decidedAt: card.decidedAt?.toISOString() ?? null, href,
    owner: card.owner, dissentCount: card.dissentCount, outcome: card.outcome,
  };
}

// The pack position of each cited decision (1 is the checked decision).
function citeNumbers(cites: string[], order: string[]): number[] {
  return [...new Set(cites.map((id) => order.indexOf(id) + 1).filter((n) => n > 0))].sort((a, b) => a - b);
}

function similarView(row: SimilarRow): SimilarDecision {
  return { id: row.id, number: row.number, question: row.question, status: row.status, decidedAt: row.decidedAt, href: row.href };
}

// Which stored verdicts the panel may show: hidden for members without AI (FR-42).
const AI_OFF_STATES = new Set(["not_configured", "off", "paused", "hidden"]);

export const decisionCheckService = {
  // FR-36: no AI, works when AI is off; up to three, not the one being edited.
  async similar(userId: string, input: SimilarDecisionsInput): Promise<SimilarDecision[]> {
    await requireMember(prismaTx, input.workspaceId, userId);
    if (input.question.trim().length < 12) return [];
    const rows = await similarDecisions(prismaTx, { workspaceId: input.workspaceId, question: input.question, outcome: input.outcome, excludeId: input.excludeId, limit: SIMILAR_SHOWN });
    return rows.map(similarView);
  },

  // FR-37, FR-39: a check before Propose or Finalize. The verdicts come back
  // with a ticket (checkId) the decision services accept for 15 minutes.
  async checkDraft(userId: string, input: CheckDraftInput, now = new Date()): Promise<CheckDraftResult> {
    await requireAiReady(prismaTx, userId, input.workspaceId, now);
    if (input.decisionId) {
      const saved = await prisma.decision.findFirst({ where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null }, select: { id: true } });
      if (!saved) throw new AppError("NOT_FOUND", "Decision not found.");
    }
    const subject: CheckSubject = { decisionId: input.decisionId ?? null, question: input.question, outcome: input.outcome, rationale: input.rationale, type: input.type };
    const run = await runCheck(prismaTx, userId, input.workspaceId, subject, now);
    if (!run.candidates) return { checkId: null, verdicts: [], candidates: 0, sources: [] };
    const refs = run.pack.map(toSourceRef);
    const ticket: CheckTicket = { kind: "check-ticket", decisionId: subject.decisionId, questionHash: questionHash(input.question), candidates: run.candidates, verdicts: run.verdicts };
    const checkId = await writeCache({
      key: sha256(JSON.stringify(["check-ticket", userId, input.workspaceId, subject.decisionId, ticket.questionHash, sourceHash(refs), run.verdicts])),
      workspaceId: input.workspaceId, userId, feature: "CHECK", output: ticket, sources: refs, sourceHash: sourceHash(refs),
      usageId: run.usageId ? BigInt(run.usageId) : null, ttlMs: CHECK_CHOICE_TTL_MS,
    }, prismaTx, now);
    const order = [SELF, ...run.pack.slice(1).map((source) => source.refId)];
    const verdicts = byVerdict(run.verdicts.filter((item) => item.verdict !== "UNRELATED")).flatMap((item): CheckVerdictView[] => {
      const card = run.cards.get(item.candidateId);
      const source = run.pack.find((entry) => entry.refId === item.candidateId);
      if (!card || !source) return [];
      return [{ id: null, candidate: candidateView(card, source.href), verdict: item.verdict, reason: item.reason, cites: citeNumbers(item.cites, order), acknowledged: false, dismissed: false }];
    });
    const sources = sourceViews(refs).filter((view, index) => index > 0 || Boolean(subject.decisionId));
    return { checkId, verdicts, candidates: run.candidates, sources };
  },

  // F8 "Check again": a steward re-checks the saved decision; results replace
  // the stored ones for its current version.
  async checkDecision(userId: string, input: CheckDecisionInput, now = new Date()): Promise<DecisionChecksView> {
    const role = await requireMember(prismaTx, input.workspaceId, userId);
    const decision = await prisma.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
      select: { id: true, workspaceId: true, question: true, outcome: true, rationale: true, type: true, version: true, createdById: true, ownerId: true },
    });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    if (!canSteward(role, decision, userId)) throw new AppError("FORBIDDEN", "Only the decision's creator, its owner or a workspace manager can check it again.");
    await requireAiReady(prismaTx, userId, input.workspaceId, now);
    const run = await runCheck(prismaTx, userId, input.workspaceId, { decisionId: decision.id, question: decision.question, outcome: decision.outcome, rationale: decision.rationale, type: decision.type }, now);
    await prisma.$transaction(async (tx) => {
      await requireMutationMember(tx, input.workspaceId, userId);
      await lockDecision(tx, input.workspaceId, decision.id);
      const current = await tx.decision.findFirst({ where: { id: decision.id, deletedAt: null }, select: { version: true } });
      if (!current) throw new AppError("NOT_FOUND", "Decision not found.");
      if (current.version !== decision.version) throw new AppError("CONFLICT", "Decision changed while it was checked. Check again.");
      await storeChecks(tx, { id: decision.id, workspaceId: decision.workspaceId, version: decision.version }, run.verdicts, run.candidates, { usageId: run.usageId, now });
    });
    emitLive({ k: "decision.checked", w: input.workspaceId, x: decision.id, by: userId });
    return decisionCheckService.list(userId, { workspaceId: input.workspaceId, decisionId: decision.id }, now);
  },

  // F8: stored results (never a model call, so live notices refetch freely).
  async list(userId: string, input: ListChecksInput, now = new Date()): Promise<DecisionChecksView> {
    const context = await aiContext(prismaTx, userId, input.workspaceId, now).catch((error: unknown) => {
      if (error instanceof AppError && error.code === "NOT_FOUND") throw new AppError("NOT_FOUND", "Decision not found.");
      throw error;
    });
    const decision = await prisma.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
      select: { id: true, workspaceId: true, question: true, outcome: true, version: true, checkedVersion: true, checkedAt: true, checkCandidates: true },
    });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    const aiReady = !AI_OFF_STATES.has(context.state.state);
    const [rows, similar] = await Promise.all([
      aiReady ? prisma.decisionCheck.findMany({
        where: { decisionId: decision.id, workspaceId: decision.workspaceId, verdict: { not: "UNRELATED" }, candidate: { deletedAt: null } },
        orderBy: { createdAt: "asc" },
        select: { id: true, candidateId: true, verdict: true, reason: true, citations: true, acknowledgedAt: true, dismissedAt: true },
      }) : Promise.resolve([]),
      similarDecisions(prismaTx, { workspaceId: decision.workspaceId, question: decision.question, outcome: decision.outcome, excludeId: decision.id, limit: SIMILAR_SHOWN }),
    ]);
    const cards = await loadDecisionCards(prismaTx, rows.map((row) => row.candidateId));
    const verdicts = byVerdict(rows.flatMap((row): CheckVerdictView[] => {
      const card = cards.get(row.candidateId);
      if (!card) return [];
      // A candidate replaced since the check is at most related (FR-38).
      const verdict: CheckVerdict = card.status === "SUPERSEDED" && row.verdict !== "RELATED" ? "RELATED" : row.verdict;
      const cites = Array.isArray(row.citations) ? row.citations.filter((id): id is string => typeof id === "string") : [];
      return [{
        id: row.id,
        candidate: candidateView(card, `/workspace/${encodeURIComponent(decision.workspaceId)}/decisions/${encodeURIComponent(card.id)}`),
        verdict,
        reason: row.reason,
        cites: citeNumbers(cites, [decision.id, card.id]),
        acknowledged: Boolean(row.acknowledgedAt),
        dismissed: Boolean(row.dismissedAt),
      }];
    }));
    return {
      checkedAt: decision.checkedAt?.toISOString() ?? null,
      checkedVersion: decision.checkedVersion,
      currentVersion: decision.version,
      candidates: decision.checkCandidates ?? 0,
      verdicts,
      dismissed: verdicts.filter((item) => item.dismissed).length,
      similar: similar.map(similarView),
      aiReady,
    };
  },

  // FR-40: a steward hides a verdict for everyone.
  async dismiss(userId: string, input: DismissCheckInput, now = new Date()): Promise<DecisionChecksView> {
    const decisionId = await prisma.$transaction(async (tx) => {
      const role = await requireMutationMember(tx, input.workspaceId, userId);
      const row = await tx.decisionCheck.findFirst({
        where: { id: input.checkId, workspaceId: input.workspaceId },
        select: { id: true, decisionId: true, dismissedAt: true, decision: { select: { createdById: true, ownerId: true, deletedAt: true } } },
      });
      if (!row || row.decision.deletedAt) throw new AppError("NOT_FOUND", "That check is no longer there.");
      if (!canSteward(role, row.decision, userId)) throw new AppError("FORBIDDEN", "Only the decision's creator, its owner or a workspace manager can dismiss this.");
      if (!row.dismissedAt) await tx.decisionCheck.update({ where: { id: row.id }, data: { dismissedAt: now, dismissedById: userId } });
      return row.decisionId;
    });
    emitLive({ k: "decision.checked", w: input.workspaceId, x: decisionId, by: userId });
    return decisionCheckService.list(userId, { workspaceId: input.workspaceId, decisionId }, now);
  },
};

// Stored results for one decision version (FR-37): one row per candidate; a
// verdict that stands unchanged keeps its dismissal and acknowledgement. The
// checked columns are written without touching updatedAt or version.
export async function storeChecks(
  tx: Db,
  decision: { id: string; workspaceId: string; version: number },
  verdicts: TicketVerdict[],
  candidates: number,
  options: { usageId: string | null; now: Date },
): Promise<void> {
  const existing = await tx.decisionCheck.findMany({
    where: { decisionId: decision.id },
    select: { candidateId: true, verdict: true, candidateVersion: true, acknowledgedAt: true, acknowledgedById: true, dismissedAt: true, dismissedById: true, notifiedAt: true },
  });
  const before = new Map(existing.map((row) => [row.candidateId, row]));
  const live = await tx.decision.findMany({
    where: { id: { in: verdicts.map((item) => item.candidateId) }, workspaceId: decision.workspaceId, deletedAt: null },
    select: { id: true },
  });
  const present = new Set(live.map((row) => row.id));
  const kept = verdicts.filter((item) => present.has(item.candidateId) && item.candidateId !== decision.id);
  await tx.decisionCheck.deleteMany({ where: { decisionId: decision.id } });
  if (kept.length) {
    await tx.decisionCheck.createMany({
      data: kept.map((item) => {
        const previous = before.get(item.candidateId);
        const same = previous && previous.verdict === item.verdict;
        return {
          workspaceId: decision.workspaceId,
          decisionId: decision.id,
          candidateId: item.candidateId,
          verdict: item.verdict,
          reason: item.reason.slice(0, 240),
          citations: item.cites.map((id) => (id === SELF ? decision.id : id)),
          decisionVersion: decision.version,
          candidateVersion: item.candidateVersion,
          acknowledgedAt: same ? previous.acknowledgedAt : null,
          acknowledgedById: same ? previous.acknowledgedById : null,
          dismissedAt: same ? previous.dismissedAt : null,
          dismissedById: same ? previous.dismissedById : null,
          notifiedAt: same ? previous.notifiedAt : null,
          usageId: options.usageId ? BigInt(options.usageId) : null,
          createdAt: options.now,
        };
      }),
    });
  }
  await tx.$executeRaw`
    UPDATE "Decision" SET "checkedVersion" = ${decision.version}, "checkedAt" = ${options.now}, "checkCandidates" = ${candidates}
    WHERE "id" = ${decision.id}
  `;
}
