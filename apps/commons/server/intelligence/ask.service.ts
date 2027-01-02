import {
  ASK_QUESTION_MAX,
  ASK_QUESTION_MIN,
  askOutputSchema,
  type AiTerms,
  type AskAnswer,
  type AskInput,
  type AskOutput,
  type AskScope,
  type DecisionCardView,
} from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { AI_COPY } from "../../lib/ai/labels";
import { MAX_SOURCES, SOURCE_CHARS } from "../../lib/ai/limits";
import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { normalizeInput } from "../ai/cache";
import { citedIds, toCitedText } from "../ai/citations";
import { isEligibleSource, isReadableSource } from "../ai/eligible";
import { channelScope, decisionScope, mergePack, pageScope, retrieveCandidates } from "../ai/retrieve";
import { runAi } from "../ai/run";
import { decisionCardView, decisionTitle, loadDecisionCards, type Source } from "../ai/sources";
import { aiContext } from "../ai/state";
import { prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { requirePage } from "../pages/page.access";
import { isPrivateConversation, requireConversation } from "../services/conversation.access";
import { ASK_INSTRUCTIONS, askPrompt } from "./prompts/ask";
import { hasFullMember } from "../enterprise/membership";

// Ask the workspace (H6 TDD, Ask; FRD FR-25 to FR-31). A member's question
// is answered from the record: the scope's own content first, then workspace
// retrieval, in one guarded call (runAi) whose every paragraph cites its
// sources. Decision cards come from the database, never from model text.
// Nothing of the question or the answer is stored beyond runAi's cache
// (FR-31), and an ask writes no activity event: it is private to the member.

type Db = Prisma.TransactionClient;

export const DECISION_NOT_FOUND = "Decision not found.";
const CITED = ["paragraphs[]"];

type ResolvedScope = { scope: AskScope; label: string; workspaceId: string };

// The scope must be in this workspace and readable (NOT_FOUND otherwise,
// never FORBIDDEN, which would confirm it exists); on free terms a private
// conversation or private page is refused with the FR-30 message.
async function resolveScope(db: Db, userId: string, workspaceId: string, scope: AskScope, terms: AiTerms): Promise<ResolvedScope> {
  if (scope.kind === "decision") {
    const decision = await db.decision.findFirst({
      where: { id: scope.id, workspaceId, deletedAt: null, workspace: { members: hasFullMember(userId) } },
      select: { question: true, number: true },
    });
    if (!decision) throw new AppError("NOT_FOUND", DECISION_NOT_FOUND);
    return { scope, workspaceId, label: decisionTitle(decision) };
  }
  if (scope.kind === "page") {
    const page = await requirePage(db, userId, scope.id, "read", { workspaceId });
    // A database row answers to its database: access is the governing one.
    if (terms === "free" && page.access === "PRIVATE") throw new AppError("FORBIDDEN", AI_COPY.freeTermsPrivate);
    return { scope, workspaceId, label: pageTitleOrUntitled(page.title) };
  }
  const conversation = await requireConversation(db, userId, scope.id, "read", { workspaceId });
  if (terms === "free" && isPrivateConversation(conversation.kind)) throw new AppError("FORBIDDEN", AI_COPY.freeTermsPrivate);
  const label = conversation.kind === "PUBLIC_CHANNEL" || conversation.kind === "PRIVATE_CHANNEL"
    ? `#${conversation.name ?? "channel"}`
    : conversation.kind === "DIRECT" ? "Direct message" : "Group message";
  return { scope, workspaceId, label };
}

// The scope's own content, put first in the pack (FR-26).
function scopeCandidates(db: Db, viewer: { userId: string; terms: AiTerms }, scope: AskScope, question: string) {
  if (scope.kind === "decision") return decisionScope(db, viewer, scope.id);
  if (scope.kind === "page") return pageScope(db, viewer, scope.id);
  return channelScope(db, viewer, scope.id, question);
}

// FR-30 for a decision scope: its source (a message or a page) is readable by
// the member but was left out on free terms.
async function scopeSkippedPrivate(db: Db, userId: string, scope: AskScope, terms: AiTerms): Promise<number> {
  if (terms !== "free" || scope.kind !== "decision") return 0;
  const decision = await db.decision.findUnique({ where: { id: scope.id }, select: { sourceMessageId: true, sourcePageId: true } });
  const refs = [
    decision?.sourceMessageId ? { type: "message" as const, refId: decision.sourceMessageId } : null,
    decision?.sourcePageId ? { type: "page" as const, refId: decision.sourcePageId } : null,
  ].filter((ref) => ref !== null);
  let skipped = 0;
  for (const ref of refs) {
    if (await isReadableSource(db, userId, ref) && !await isEligibleSource(db, userId, ref, terms)) skipped += 1;
  }
  return skipped;
}

// Plain, short follow-up questions that could be asked next (FR-27).
function cleanFollowUps(followUps: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of followUps) {
    const text = item.replace(/\s+/g, " ").trim().slice(0, ASK_QUESTION_MAX);
    if (text.length < ASK_QUESTION_MIN || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
    if (out.length >= 3) break;
  }
  return out;
}

// Cards for the decisions the answer cites, read fresh from the database in
// the order they are cited (FR-15, F4.2).
async function citedCards(db: Db, workspaceId: string, decisionIds: string[]): Promise<DecisionCardView[]> {
  const cards = await loadDecisionCards(db, decisionIds);
  return decisionIds
    .map((id) => cards.get(id))
    .filter((card) => card !== undefined && card.workspaceId === workspaceId)
    .map((card) => decisionCardView(card!));
}

export const askService = {
  async ask(userId: string, input: AskInput, options: { db?: Db; now?: Date } = {}): Promise<AskAnswer> {
    const db = options.db ?? prismaTx;
    const now = options.now ?? new Date();
    const question = input.question.replace(/\s+/g, " ").trim();
    // Membership first: outsiders learn nothing (NOT_FOUND).
    const context = await aiContext(db, userId, input.workspaceId, now);
    const terms = context.state.terms;
    const resolved = input.scope ? await resolveScope(db, userId, input.workspaceId, input.scope, terms) : null;

    // Sources only when AI is ready: otherwise runAi refuses the request with
    // its state, before any work, and logs the refusal (FR-1, FR-7).
    let sources: Source[] = [];
    let skippedPrivate = 0;
    if (context.state.state === "ready") {
      const viewer = { userId, terms };
      const scoped = resolved ? await scopeCandidates(db, viewer, resolved.scope, question) : [];
      const retrieved = await retrieveCandidates(db, {
        userId, workspaceId: input.workspaceId, terms, query: question, maxSources: MAX_SOURCES, charBudget: SOURCE_CHARS.ASK,
        exclude: scoped.map((item) => ({ type: item.type, refId: item.refId })),
      });
      sources = mergePack(scoped, retrieved.candidates, SOURCE_CHARS.ASK, MAX_SOURCES);
      skippedPrivate = retrieved.skippedPrivate + (resolved ? await scopeSkippedPrivate(db, userId, resolved.scope, terms) : 0);
    }

    const result = await runAi<AskOutput>({
      feature: "ASK",
      db,
      viewer: { userId },
      workspaceId: input.workspaceId,
      schema: askOutputSchema,
      system: ASK_INSTRUCTIONS,
      buildPrompt: (pack) => askPrompt(question, pack, resolved?.label),
      sources,
      // Same member, scope and normalized question, and the same pack (FR-16).
      cacheKeyParts: [normalizeInput(question), resolved ? `${resolved.scope.kind}:${resolved.scope.id}` : "workspace"],
      citedElements: CITED,
      isNotFound: (output) => output.status === "NOT_FOUND",
      now,
    });

    // No sources, the model's NOT_FOUND, or nothing cited that survived (FR-29).
    if (result.status === "not_found") {
      return { status: "NOT_FOUND", paragraphs: [], followUps: [], cards: [], sources: [], skippedPrivate, usageId: result.usageId, cached: result.cached };
    }
    const cited = citedIds(result.output, CITED);
    const decisionIds = result.sources.filter((ref) => ref.type === "decision" && cited.has(ref.id)).map((ref) => ref.refId);
    return {
      status: result.output.status,
      paragraphs: result.output.paragraphs.map((paragraph) => toCitedText({ text: paragraph.text.trim(), sources: paragraph.sources }, result.sources)),
      followUps: cleanFollowUps(result.output.followUps),
      cards: await citedCards(db, input.workspaceId, decisionIds),
      sources: result.views,
      skippedPrivate,
      usageId: result.usageId,
      cached: result.cached,
    };
  },
};
