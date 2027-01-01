import { draftOutputSchema, type DecisionDraft, type DraftCreateInput, type DraftOutput, type DraftResult, type DraftTarget } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { OUTPUT_TOKENS } from "../../lib/ai/limits";
import { draftFormFields } from "../../lib/intelligence/draft-fields";
import { toCitedText } from "../ai/citations";
import { aiTerms } from "../ai/config";
import { issueDraftToken } from "../ai/draft-token";
import { runAi } from "../ai/run";
import type { SourceRef } from "../ai/sources";
import { prismaTx } from "../db/prisma";
import { discussionDraftSources, messageDraftSources, pageDraftSources, pageTarget, requireDraftSource, selectionDraftSources, type DraftPack } from "./draft-sources";
import { DRAFT_CITED, DRAFT_SYSTEM, draftPrompt } from "./prompts/draft";

// Draft a decision (H6 TDD, Draft a decision; FRD F5, FR-32 to FR-35): the
// source's replies, messages or blocks go to the model through runAi (quotas,
// the cache for 15 minutes per source and version, citations or nothing);
// the draft comes back with every field cited, the create form's fields for
// its type (lib/intelligence/draft-fields.ts), the cited sources, where Use
// this draft opens, and the token decision.create needs to mark the proposal
// AI-assisted. Nothing is saved: the member proposes from the form.

type Db = Prisma.TransactionClient;

const EMPTY: DecisionDraft = { question: null, type: "GENERAL", outcome: null, rationale: null, alternatives: [], followUps: [], openQuestions: [], disagreement: [] };

function loadPack(db: Db, viewer: { userId: string; terms: ReturnType<typeof aiTerms> }, input: DraftCreateInput): Promise<DraftPack> {
  const { source, workspaceId } = input;
  switch (source.kind) {
    case "discussion": return discussionDraftSources(db, workspaceId, source.id);
    case "message": return messageDraftSources(db, viewer, workspaceId, source.id);
    case "page": return pageDraftSources(db, viewer, workspaceId, source.id);
    case "selection": return selectionDraftSources(db, viewer, workspaceId, source.id, source.blockIds ?? []);
  }
}

// Model output (source ids) as the draft shown (numbers in pack order).
export function draftView(output: DraftOutput, refs: SourceRef[]): DecisionDraft {
  const cited = (element: { text: string; sources: string[] } | null) => (element && element.text.trim() ? toCitedText({ ...element, text: element.text.trim() }, refs) : null);
  const list = (items: { text: string; sources: string[] }[]) => items.map(cited).filter((item): item is NonNullable<typeof item> => item !== null);
  return {
    question: cited(output.question),
    type: output.type,
    outcome: cited(output.outcome),
    rationale: cited(output.rationale),
    alternatives: list(output.alternatives),
    followUps: list(output.followUps),
    openQuestions: list(output.openQuestions),
    disagreement: output.disagreement
      .filter((item) => item.who.trim() || item.why.trim())
      .map((item) => ({ who: toCitedText({ text: item.who.trim(), sources: item.sources }, refs), why: toCitedText({ text: item.why.trim(), sources: item.sources }, refs) })),
  };
}

export function draftFields(draft: DecisionDraft): Record<string, string> {
  return draftFormFields({
    question: draft.question?.text ?? null,
    type: draft.type,
    outcome: draft.outcome?.text ?? null,
    rationale: draft.rationale?.text ?? null,
    alternatives: draft.alternatives.map((item) => item.text),
    followUps: draft.followUps.map((item) => item.text),
    openQuestions: draft.openQuestions.map((item) => item.text),
    disagreement: draft.disagreement.map((item) => ({ who: item.who.text, why: item.why.text })),
  });
}

function target(input: DraftCreateInput, pack: DraftPack, output: DraftOutput | null): DraftTarget | null {
  const { source } = input;
  if (source.kind === "discussion") return { kind: "discussion", discussionId: source.id };
  if (source.kind === "message") return pack.conversationId ? { kind: "message", conversationId: pack.conversationId, messageId: source.id } : null;
  const cited = [...(output?.question?.sources ?? []), ...(output?.outcome?.sources ?? [])];
  const block = pageTarget(pack.blocks, source.kind, cited);
  return block ? { kind: "page", pageId: source.id, ...block } : null;
}

export async function createDraft(userId: string, input: DraftCreateInput, db: Db = prismaTx, now = new Date()): Promise<DraftResult> {
  const viewer = { userId, terms: aiTerms() };
  // FR-32: readable, and eligible on these terms, before anything is read.
  await requireDraftSource(db, viewer, input.source);
  const pack = await loadPack(db, viewer, input);
  const { kind, id } = input.source;
  const result = await runAi<DraftOutput>({
    feature: "DRAFT",
    db,
    viewer: { userId },
    workspaceId: input.workspaceId,
    schema: draftOutputSchema,
    system: DRAFT_SYSTEM,
    buildPrompt: (sources) => draftPrompt(kind, sources),
    sources: pack.sources,
    // The same source and version reuse the draft for 15 minutes (FR-16).
    cacheKeyParts: [kind, id, [...(input.source.blockIds ?? [])].sort()],
    maxOutputTokens: OUTPUT_TOKENS.DRAFT,
    citedElements: DRAFT_CITED,
    now,
  });
  const aiDraftToken = issueDraftToken({ userId, sourceKind: kind, sourceId: id, now: now.getTime() });
  if (result.status !== "ok") {
    // Nothing the record supports: every field shows "Not found in the discussion".
    return { draft: EMPTY, fields: {}, sources: [], sourceCount: pack.sources.length, aiDraftToken, usageId: result.usageId, cached: result.cached, target: target(input, pack, null) };
  }
  const draft = draftView(result.output, result.sources);
  return {
    draft,
    fields: draftFields(draft),
    sources: result.views,
    sourceCount: pack.sources.length,
    aiDraftToken,
    usageId: result.usageId,
    cached: result.cached,
    target: target(input, pack, result.output),
  };
}

export const draftService = { create: createDraft };
