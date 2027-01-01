import type { DecisionCardView, SourceType, SourceView } from "@repo/validators/intelligence";
import { DECISION_TYPE_LABELS, type DecisionType } from "@repo/validators/decision";
import type { Prisma } from "../../app/generated/prisma/client";

import { CARD_DISSENT_CHARS, CARD_DISSENTS, CARD_REASON_CHARS } from "../../lib/ai/limits";
import { templateValues } from "../../lib/decision-templates";

// Sources and decision cards (H6 TDD, AI core; FRD FR-11, FR-14, FR-15). A
// source is one eligible item sent to the model, with an id (S1, S2, …) and
// a link built by Commons from its route, never from model text.

type Db = Prisma.TransactionClient;

export type DecisionCard = {
  id: string;
  workspaceId: string;
  number: number | null;
  question: string;
  type: DecisionType;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  owner: string | null;
  approvedBy: string[];
  decidedAt: Date | null;
  outcome: string | null;
  reason: string | null;
  alternatives: string | null;
  confidence: string | null;
  reversibility: string | null;
  revisitAt: Date | null;
  dissentCount: number;
  dissents: { author: string; body: string }[];
  replacedBy: { id: string; question: string; status: DecisionCard["status"] } | null;
  replaces: { id: string; question: string; status: DecisionCard["status"] } | null;
  conflictsWith: { id: string; question: string }[];
  aiAssisted: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type Source = {
  // S1, S2, … in pack order.
  id: string;
  type: SourceType;
  refId: string;
  workspaceId: string;
  title: string;
  // Where it lives: "Decisions", "#product", "Discussion: Search", a page's parent.
  place: string;
  author: string | null;
  date: Date;
  text: string;
  href: string;
  updatedAt: Date;
  card?: DecisionCard;
};

// What the cache keeps of a source: enough to show it and re-check it.
export type SourceRef = {
  id: string;
  type: SourceType;
  refId: string;
  updatedAt: string;
  title: string;
  href: string;
  place: string;
  author: string | null;
  date: string;
};

// Links from Commons routes only (FR-11, FR-12).
export function sourceHref(type: SourceType, ids: { workspaceId: string; id: string; discussionId?: string | null; conversationId?: string | null }): string {
  const base = `/workspace/${encodeURIComponent(ids.workspaceId)}`;
  switch (type) {
    case "decision": return `${base}/decisions/${encodeURIComponent(ids.id)}`;
    case "discussion": return `${base}/discussions/${encodeURIComponent(ids.id)}`;
    case "comment": return ids.discussionId ? `${base}/discussions/${encodeURIComponent(ids.discussionId)}#comment-${encodeURIComponent(ids.id)}` : base;
    case "message": return ids.conversationId ? `${base}/c/${encodeURIComponent(ids.conversationId)}?m=${encodeURIComponent(ids.id)}` : base;
    case "page": return `${base}/pages/${encodeURIComponent(ids.id)}`;
  }
}

export function toSourceRef(source: Source): SourceRef {
  return {
    id: source.id, type: source.type, refId: source.refId, updatedAt: source.updatedAt.toISOString(), title: source.title,
    href: source.href, place: source.place, author: source.author, date: source.date.toISOString(),
  };
}

// Renumbers a pack S1…Sn in order, dropping repeats of the same item.
export function numberSources<T extends Omit<Source, "id">>(sources: T[]): (T & { id: string })[] {
  const seen = new Set<string>();
  const out: (T & { id: string })[] = [];
  for (const source of sources) {
    const key = `${source.type}:${source.refId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...source, id: `S${out.length + 1}` });
  }
  return out;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

// Cited sources as shown, numbered from 1 in the order of the pack.
export function sourceViews(refs: SourceRef[], citedIds?: Set<string>): SourceView[] {
  return refs.map((ref, index) => ({ ref, n: index + 1 }))
    .filter(({ ref }) => !citedIds || citedIds.has(ref.id))
    .map(({ ref, n }) => ({ n, type: ref.type, title: ref.title, place: ref.place, date: ref.date.slice(0, 10), href: ref.href, author: ref.author }));
}

const clip = (text: string | null | undefined, max: number) => {
  if (!text) return null;
  const flat = text.trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

// The rationale, or a non-General type's first template fields (FR-15).
function cardReason(decision: { type: DecisionType; rationale: string | null; alternatives: string | null; followUp: string | null; templateFields: unknown }): string | null {
  if (decision.type === "GENERAL") return clip(decision.rationale, CARD_REASON_CHARS);
  const values = templateValues(decision);
  const text = Object.entries(values).filter(([key]) => key !== "alternatives" && key !== "followUp").map(([key, value]) => `${key}: ${value}`).join("\n");
  return clip(text || decision.rationale, CARD_REASON_CHARS);
}

const personLabel = (user: { name: string | null; username: string } | null) => (user ? user.name?.trim() || user.username : null);

// Decision cards in one batched read (FR-15). Deleted decisions are left out.
export async function loadDecisionCards(db: Db, ids: string[]): Promise<Map<string, DecisionCard>> {
  if (!ids.length) return new Map();
  const rows = await db.decision.findMany({
    where: { id: { in: [...new Set(ids)] }, deletedAt: null },
    select: {
      id: true, workspaceId: true, number: true, question: true, type: true, status: true, decidedAt: true, outcome: true, rationale: true,
      alternatives: true, followUp: true, templateFields: true, confidence: true, reversibility: true, revisitAt: true, aiAssisted: true,
      createdAt: true, updatedAt: true, createdByLabel: true,
      owner: { select: { name: true, username: true } },
      reviews: { where: { state: { in: ["APPROVED", "DISAGREE_COMMIT"] } }, select: { reviewerLabel: true }, orderBy: { respondedAt: "asc" } },
      dissents: { where: { withdrawnAt: null }, select: { authorLabel: true, body: true }, orderBy: { createdAt: "asc" } },
      replacementLink: { select: { replacementDecision: { select: { id: true, question: true, status: true, deletedAt: true } } } },
      predecessorLink: { select: { previousDecision: { select: { id: true, question: true, status: true, deletedAt: true } } } },
      linksFrom: { where: { type: "CONFLICTS_WITH", to: { deletedAt: null } }, select: { to: { select: { id: true, question: true } } } },
      linksTo: { where: { type: "CONFLICTS_WITH", from: { deletedAt: null } }, select: { from: { select: { id: true, question: true } } } },
    },
  });
  return new Map(rows.map((row) => {
    const replacement = row.replacementLink?.replacementDecision;
    const previous = row.predecessorLink?.previousDecision;
    const card: DecisionCard = {
      id: row.id,
      workspaceId: row.workspaceId,
      number: row.number,
      question: row.question,
      type: row.type,
      status: row.status,
      owner: personLabel(row.owner) ?? row.createdByLabel,
      approvedBy: row.reviews.map((review) => review.reviewerLabel),
      decidedAt: row.decidedAt,
      outcome: clip(row.outcome, CARD_REASON_CHARS),
      reason: cardReason(row),
      alternatives: row.type === "GENERAL" ? clip(row.alternatives, 600) : null,
      confidence: row.confidence,
      reversibility: row.reversibility,
      revisitAt: row.revisitAt,
      dissentCount: row.dissents.length,
      dissents: row.dissents.slice(0, CARD_DISSENTS).map((dissent) => ({ author: dissent.authorLabel, body: clip(dissent.body, CARD_DISSENT_CHARS) ?? "" })),
      replacedBy: replacement && !replacement.deletedAt ? { id: replacement.id, question: replacement.question, status: replacement.status } : null,
      replaces: previous && !previous.deletedAt ? { id: previous.id, question: previous.question, status: previous.status } : null,
      conflictsWith: [...row.linksFrom.map((link) => link.to), ...row.linksTo.map((link) => link.from)],
      aiAssisted: row.aiAssisted,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    return [row.id, card] as const;
  }));
}

const STATUS_WORDS: Record<DecisionCard["status"], string> = { PROPOSED: "Proposed", DECIDED: "Decided", SUPERSEDED: "Replaced" };

export function decisionTitle(card: Pick<DecisionCard, "number" | "question">): string {
  return card.number ? `Decision ${card.number}: ${card.question}` : card.question;
}

// The card as the UI shows it (F4.2): from the database, never model text.
export function decisionCardView(card: DecisionCard): DecisionCardView {
  return {
    id: card.id,
    number: card.number,
    question: card.question,
    type: card.type,
    status: card.status,
    owner: card.owner,
    decidedAt: card.decidedAt?.toISOString() ?? null,
    reason: card.reason ? card.reason.split("\n")[0]!.slice(0, 200) : null,
    dissentCount: card.dissentCount,
    replacedBy: card.replacedBy,
    aiAssisted: card.aiAssisted,
    href: sourceHref("decision", { workspaceId: card.workspaceId, id: card.id }),
  };
}

// A decision as a source in a pack.
export function decisionSource(card: DecisionCard): Omit<Source, "id"> {
  return {
    type: "decision",
    refId: card.id,
    workspaceId: card.workspaceId,
    title: decisionTitle(card),
    place: `${DECISION_TYPE_LABELS[card.type]} · ${STATUS_WORDS[card.status]}`,
    author: card.owner,
    date: card.decidedAt ?? card.createdAt,
    text: "",
    href: sourceHref("decision", { workspaceId: card.workspaceId, id: card.id }),
    updatedAt: card.updatedAt,
    card,
  };
}

export { day as isoDay };
