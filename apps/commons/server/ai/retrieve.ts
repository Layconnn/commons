import type { AiTerms, SourceType } from "@repo/validators/intelligence";
import { Prisma } from "../../app/generated/prisma/client";

import { CHANNEL_EXCERPTS, EXCERPT_CHARS, MAX_SOURCES, SCOPE_PAGE_CHARS } from "../../lib/ai/limits";
import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { termsOf } from "../services/search.service";
import { eligibleConversationWhere, eligibleMessageSql, eligiblePageSql, eligiblePageWhere, memberOfWorkspaceSql } from "./eligible";
import { decisionCardText, trimTo } from "./prompt";
import { decisionSource, loadDecisionCards, numberSources, sourceHref, type Source } from "./sources";
import { hasFullMember } from "../enterprise/membership";

// Retrieval (H6 TDD, AI core; FRD FR-13, FR-14, FR-26, NFR-4). Full-text
// search over the stored, GIN-indexed searchVector columns, with an answer
// query (any important word may match) instead of search's AND of every
// word, eligibility in each branch, and decisions first in the pack.

type Db = Prisma.TransactionClient;
type Candidate = Omit<Source, "id">;

// English stop words plus very common short words; a question's important
// words are what is left.
const STOP_WORDS = new Set((
  "a about above after again against all am an and any are as at be because been before being below between both but by can could " +
  "did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in " +
  "into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same " +
  "she should so some such than that the their theirs them themselves then there these they this those through to too under until up " +
  "very was we were what when where which while who whom why will with would you your yours yourself yourselves " +
  "also ever get got let lets may might must shall us via yes yet whats whos dont didnt doesnt cant wont isnt arent wasnt " +
  "tell know think thing things anything something someone anyone please thanks ok okay one two did does"
).split(/\s+/));

const MAX_TERMS = 12;
const PREFIX_MIN = 5;

// "What did we decide about search?" -> "decide:* | search". Terms are
// letters, digits and underscores only (termsOf), so no input can inject
// tsquery syntax. null when nothing important is left.
export function buildAnswerTsQuery(text: string): string | null {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const term of termsOf(text)) {
    if (term.length < 2 || STOP_WORDS.has(term) || seen.has(term)) continue;
    seen.add(term);
    terms.push(term.length >= PREFIX_MIN ? `${term}:*` : term);
    if (terms.length >= MAX_TERMS) break;
  }
  return terms.length ? terms.join(" | ") : null;
}

// FR-14: decision ×2, decided ×1.3, superseded ×0.7, verified page ×1.2, and
// a recency lift for the last 30 days.
export const RETRIEVAL_BOOST: Record<SourceType, number> = { decision: 2, discussion: 1.4, comment: 1, message: 0.9, page: 1.2 };
const DECIDED_BOOST = 1.3;
const SUPERSEDED_BOOST = 0.7;
const VERIFIED_BOOST = 1.2;
const RECENT_LIFT = 1.15;
const RECENT_DAYS = 30;
const PAGE_HEADLINE_SOURCE = 20_000;

type Row = {
  type: SourceType; id: string; workspace_id: string; title: string; excerpt: string | null; author: string | null;
  discussion_id: string | null; conversation_id: string | null; conversation_kind: string | null; place: string | null;
  updated_at: Date; created_at: Date; rank: number;
};

export type RetrieveOptions = {
  userId: string;
  workspaceId: string;
  terms: AiTerms;
  query: string;
  maxSources?: number;
  charBudget: number;
  types?: SourceType[];
  // Items already in the pack (scope content), left out here.
  exclude?: { type: SourceType; refId: string }[];
};

export type RetrieveResult = { sources: Source[]; skippedPrivate: number };

const recency = (alias: string, column: string) =>
  Prisma.sql`CASE WHEN ${Prisma.raw(`${alias}."${column}"`)} > now() - make_interval(days => ${RECENT_DAYS}) THEN ${RECENT_LIFT}::float8 ELSE 1.0::float8 END`;

function candidateFromRow(row: Row): Candidate {
  const base = { workspaceId: row.workspace_id, author: row.author, date: row.created_at, updatedAt: row.updated_at, refId: row.id };
  const text = trimTo((row.excerpt ?? "").replace(/\s+/g, " ").trim(), EXCERPT_CHARS);
  switch (row.type) {
    case "discussion":
      return { ...base, type: "discussion", title: row.title, place: "Discussion", text: `${row.title}\n${text}`, href: sourceHref("discussion", { workspaceId: row.workspace_id, id: row.id }) };
    case "comment":
      return { ...base, type: "comment", title: row.title, place: `Reply in “${row.title}”`, text, href: sourceHref("comment", { workspaceId: row.workspace_id, id: row.id, discussionId: row.discussion_id }) };
    case "message":
      return { ...base, type: "message", title: row.place ?? "Message", place: row.place ?? "Message", text, href: sourceHref("message", { workspaceId: row.workspace_id, id: row.id, conversationId: row.conversation_id }) };
    case "page":
      return { ...base, type: "page", title: pageTitleOrUntitled(row.title), place: row.place ?? "Page", text, href: sourceHref("page", { workspaceId: row.workspace_id, id: row.id }) };
    default:
      return { ...base, type: row.type, title: row.title, place: "", text, href: sourceHref(row.type, { workspaceId: row.workspace_id, id: row.id }) };
  }
}

// Fits the pack to the budget: decisions first, then by rank; at most
// maxSources; each source's text (or card) counts against charBudget.
export function trimPack(candidates: Candidate[], charBudget: number, maxSources = MAX_SOURCES): Source[] {
  const ordered = [...candidates.filter((item) => item.type === "decision"), ...candidates.filter((item) => item.type !== "decision")];
  const kept: Candidate[] = [];
  let used = 0;
  for (const item of ordered) {
    if (kept.length >= maxSources) break;
    const cost = (item.card ? decisionCardText(item.card).length : item.text.length) + item.title.length + 80;
    if (used + cost > charBudget) continue;
    kept.push(item);
    used += cost;
  }
  return numberSources(kept);
}

// Scope content first, then retrieval, de-duplicated and trimmed (FR-26).
export function mergePack(scope: Candidate[], retrieved: Candidate[], charBudget: number, maxSources = MAX_SOURCES): Source[] {
  const seen = new Set<string>();
  const unique = [...scope, ...retrieved].filter((item) => {
    const key = `${item.type}:${item.refId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Scope content keeps its place; the rest follows the decisions-first rule.
  const scoped = unique.slice(0, scope.length);
  const rest = unique.slice(scope.length);
  return trimPack([...scoped, ...rest.filter((item) => item.type === "decision"), ...rest.filter((item) => item.type !== "decision")], charBudget, maxSources);
}

// One UNION ALL over the indexed vectors, in the shape of searchService.query,
// with eligibility per branch; headlines only for the rows returned.
export async function retrieveCandidates(db: Db, options: RetrieveOptions): Promise<{ candidates: Candidate[]; skippedPrivate: number }> {
  const tsquery = buildAnswerTsQuery(options.query);
  if (!tsquery) return { candidates: [], skippedPrivate: 0 };
  const { userId, workspaceId, terms } = options;
  const limit = Math.max(1, (options.maxSources ?? MAX_SOURCES) * 2);
  const wanted = new Set<SourceType>(options.types ?? ["decision", "discussion", "comment", "message", "page"]);
  const excluded = (type: SourceType) => (options.exclude ?? []).filter((item) => item.type === type).map((item) => item.refId);
  const notIn = (alias: string, type: SourceType) => {
    const ids = excluded(type);
    return ids.length ? Prisma.sql`AND ${Prisma.raw(`${alias}."id"`)} NOT IN (${Prisma.join(ids)})` : Prisma.empty;
  };
  const parts: Prisma.Sql[] = [];
  if (wanted.has("decision")) {
    parts.push(Prisma.sql`
      SELECT 'decision'::text AS type, x."id", x."workspaceId" AS workspace_id, x."question" AS title, NULL::text AS excerpt_source,
        x."createdByLabel" AS author, NULL::text AS discussion_id, NULL::text AS conversation_id, NULL::text AS conversation_kind, NULL::text AS place,
        x."updatedAt" AS updated_at, x."createdAt" AS created_at,
        ts_rank_cd(x."searchVector", q.query, 32) * ${RETRIEVAL_BOOST.decision}::float8
          * CASE x."status" WHEN 'DECIDED' THEN ${DECIDED_BOOST}::float8 WHEN 'SUPERSEDED' THEN ${SUPERSEDED_BOOST}::float8 ELSE 1.0::float8 END
          * ${recency("x", "updatedAt")} AS rank
      FROM "Decision" x CROSS JOIN q
      WHERE x."workspaceId" = ${workspaceId} AND x."deletedAt" IS NULL AND x."searchVector" @@ q.query AND ${memberOfWorkspaceSql(userId, "x")} ${notIn("x", "decision")}`);
  }
  if (wanted.has("discussion")) {
    parts.push(Prisma.sql`
      SELECT 'discussion'::text AS type, d."id", d."workspaceId" AS workspace_id, d."title" AS title, d."body" AS excerpt_source,
        coalesce(nullif(trim(u."name"), ''), u."username") AS author, d."id" AS discussion_id, NULL::text AS conversation_id, NULL::text AS conversation_kind, NULL::text AS place,
        d."updatedAt" AS updated_at, d."createdAt" AS created_at,
        ts_rank_cd(d."searchVector", q.query, 32) * ${RETRIEVAL_BOOST.discussion}::float8 * ${recency("d", "updatedAt")} AS rank
      FROM "Discussion" d CROSS JOIN q JOIN "User" u ON u."id" = d."authorId"
      WHERE d."workspaceId" = ${workspaceId} AND d."searchVector" @@ q.query AND ${memberOfWorkspaceSql(userId, "d")} ${notIn("d", "discussion")}`);
  }
  if (wanted.has("comment")) {
    parts.push(Prisma.sql`
      SELECT 'comment'::text AS type, c."id", c."workspaceId" AS workspace_id, pd."title" AS title, c."body" AS excerpt_source,
        coalesce(nullif(trim(u."name"), ''), u."username") AS author, c."discussionId" AS discussion_id, NULL::text AS conversation_id, NULL::text AS conversation_kind, NULL::text AS place,
        c."updatedAt" AS updated_at, c."createdAt" AS created_at,
        ts_rank_cd(c."searchVector", q.query, 32) * ${RETRIEVAL_BOOST.comment}::float8 * ${recency("c", "updatedAt")} AS rank
      FROM "Comment" c CROSS JOIN q JOIN "User" u ON u."id" = c."authorId" JOIN "Discussion" pd ON pd."id" = c."discussionId"
      WHERE c."workspaceId" = ${workspaceId} AND c."searchVector" @@ q.query AND ${memberOfWorkspaceSql(userId, "c")} ${notIn("c", "comment")}`);
  }
  if (wanted.has("message")) {
    parts.push(Prisma.sql`
      SELECT 'message'::text AS type, msg."id", msg."workspaceId" AS workspace_id, coalesce('#' || cv."name", 'Message') AS title, msg."body" AS excerpt_source,
        coalesce(nullif(trim(u."name"), ''), u."username", msg."authorLabel") AS author, NULL::text AS discussion_id, cv."id" AS conversation_id, cv."kind"::text AS conversation_kind,
        CASE WHEN cv."kind" IN ('PUBLIC_CHANNEL', 'PRIVATE_CHANNEL') THEN '#' || cv."name" WHEN cv."kind" = 'DIRECT' THEN 'Direct message' ELSE 'Group message' END AS place,
        msg."updatedAt" AS updated_at, msg."createdAt" AS created_at,
        ts_rank_cd(msg."searchVector", q.query, 32) * ${RETRIEVAL_BOOST.message}::float8 * ${recency("msg", "createdAt")} AS rank
      FROM "Message" msg CROSS JOIN q JOIN "Conversation" cv ON cv."id" = msg."conversationId" LEFT JOIN "User" u ON u."id" = msg."authorId"
      WHERE msg."workspaceId" = ${workspaceId} AND msg."searchVector" @@ q.query AND ${eligibleMessageSql(userId, terms, "msg", "cv")} ${notIn("msg", "message")}`);
  }
  if (wanted.has("page")) {
    parts.push(Prisma.sql`
      SELECT 'page'::text AS type, pg."id", pg."workspaceId" AS workspace_id, pg."title" AS title,
        coalesce(nullif(left(pg."plainText", ${PAGE_HEADLINE_SOURCE}::int), ''), pg."title") AS excerpt_source,
        pg."createdByLabel" AS author, NULL::text AS discussion_id, NULL::text AS conversation_id, NULL::text AS conversation_kind,
        CASE WHEN pg."databaseId" IS NOT NULL THEN 'Database row' ELSE 'Page' END AS place,
        coalesce(pg."lastEditedAt", pg."createdAt") AS updated_at, pg."createdAt" AS created_at,
        ts_rank_cd(pg."searchVector", q.query, 32) * ${RETRIEVAL_BOOST.page}::float8
          * CASE WHEN pg."verifiedUntil" > date_trunc('day', now() AT TIME ZONE 'UTC') THEN ${VERIFIED_BOOST}::float8 ELSE 1.0::float8 END
          * CASE WHEN coalesce(pg."lastEditedAt", pg."createdAt") > now() - make_interval(days => ${RECENT_DAYS}) THEN ${RECENT_LIFT}::float8 ELSE 1.0::float8 END AS rank
      FROM "Page" pg CROSS JOIN q
      WHERE pg."workspaceId" = ${workspaceId} AND pg."searchVector" @@ q.query AND ${eligiblePageSql(userId, terms, "pg")} ${notIn("pg", "page")}`);
  }
  // H6 slots (retrieval): H5 TASK source kind, one line after H5 row 2.
  // /H6 slots
  if (!parts.length) return { candidates: [], skippedPrivate: 0 };

  const headline = "StartSel='', StopSel='', MaxFragments=3, MaxWords=60, MinWords=20, ShortWord=2, FragmentDelimiter=' … '";
  const rows = await db.$queryRaw<Row[]>`
    WITH q AS (SELECT to_tsquery('simple', ${tsquery}) AS query),
    top AS (
      SELECT * FROM (${Prisma.join(parts, " UNION ALL ")}) results
      ORDER BY rank DESC, updated_at DESC, id DESC
      LIMIT ${limit}
    )
    SELECT top.type, top.id, top.workspace_id, top.title,
      CASE WHEN top.excerpt_source IS NULL THEN NULL
        WHEN top.type = 'message' THEN left(top.excerpt_source, ${EXCERPT_CHARS}::int)
        ELSE ts_headline('simple', top.excerpt_source, q.query, ${headline}) END AS excerpt,
      top.author, top.discussion_id, top.conversation_id, top.conversation_kind, top.place, top.updated_at, top.created_at, top.rank
    FROM top CROSS JOIN q
    ORDER BY top.rank DESC, top.updated_at DESC, top.id DESC`;

  const cards = await loadDecisionCards(db, rows.filter((row) => row.type === "decision").map((row) => row.id));
  const candidates: Candidate[] = [];
  for (const row of rows) {
    if (row.type === "decision") {
      const card = cards.get(row.id);
      if (card) candidates.push(decisionSource(card));
    } else {
      candidates.push(candidateFromRow(row));
    }
  }
  return { candidates, skippedPrivate: terms === "free" ? await countSkippedPrivate(db, userId, workspaceId, tsquery) : 0 };
}

export async function retrieveSources(db: Db, options: RetrieveOptions): Promise<RetrieveResult> {
  const { candidates, skippedPrivate } = await retrieveCandidates(db, options);
  return { sources: trimPack(candidates, options.charBudget, options.maxSources ?? MAX_SOURCES), skippedPrivate };
}

// FR-30: readable private sources (private conversations the member is in,
// their own private pages) that matched but were left out on free terms.
async function countSkippedPrivate(db: Db, userId: string, workspaceId: string, tsquery: string): Promise<number> {
  const [row] = await db.$queryRaw<Array<{ count: bigint }>>`
    WITH q AS (SELECT to_tsquery('simple', ${tsquery}) AS query)
    SELECT (
      (SELECT count(*) FROM (SELECT 1 FROM "Message" msg CROSS JOIN q JOIN "Conversation" cv ON cv."id" = msg."conversationId"
        WHERE msg."workspaceId" = ${workspaceId} AND msg."searchVector" @@ q.query AND msg."deletedAt" IS NULL AND msg."kind" <> 'SYSTEM'
          AND cv."kind" <> 'PUBLIC_CHANNEL'
          AND EXISTS (SELECT 1 FROM "ConversationMember" cm WHERE cm."conversationId" = cv."id" AND cm."userId" = ${userId})
        LIMIT 20) m)
      + (SELECT count(*) FROM (SELECT 1 FROM "Page" pg CROSS JOIN q
        WHERE pg."workspaceId" = ${workspaceId} AND pg."searchVector" @@ q.query AND NOT pg."isTemplate" AND pg."archivedAt" IS NULL
          AND (pg."access" = 'PRIVATE' OR EXISTS (SELECT 1 FROM "Page" pd WHERE pd."id" = pg."databaseId" AND pd."access" = 'PRIVATE'))
          AND ${eligiblePageSql(userId, "paid", "pg")}
        LIMIT 20) p)
    ) AS count`;
  return Number(row?.count ?? 0);
}

// ---------------------------------------------------------------------------
// Scope content (FR-26), put first in the pack by the feature
// ---------------------------------------------------------------------------

const SCOPE_COMMENTS = 30;
const SCOPE_BLOCK_CHARS = 2_000;

// A decision: its card, its source (when eligible), and the decisions it
// links to or replaces. Dissent is part of the card. [] when not readable.
export async function decisionScope(db: Db, viewer: { userId: string; terms: AiTerms }, decisionId: string): Promise<Candidate[]> {
  const decision = await db.decision.findFirst({
    where: { id: decisionId, deletedAt: null, workspace: { members: hasFullMember(viewer.userId) } },
    select: {
      id: true, workspaceId: true, sourceDiscussionId: true, sourceMessageId: true, sourceConversationId: true, sourcePageId: true,
      linksFrom: { select: { toId: true } }, linksTo: { select: { fromId: true } },
      replacementLink: { select: { replacementDecisionId: true } }, predecessorLink: { select: { previousDecisionId: true } },
    },
  });
  if (!decision) return [];
  const related = [
    ...decision.linksFrom.map((link) => link.toId), ...decision.linksTo.map((link) => link.fromId),
    decision.replacementLink?.replacementDecisionId, decision.predecessorLink?.previousDecisionId,
  ].filter((id): id is string => Boolean(id));
  const cards = await loadDecisionCards(db, [decision.id, ...related]);
  const out: Candidate[] = [];
  const own = cards.get(decision.id);
  if (own) out.push(decisionSource(own));
  if (decision.sourceDiscussionId) out.push(...await discussionContent(db, decision.workspaceId, decision.sourceDiscussionId));
  if (decision.sourceMessageId && decision.sourceConversationId) {
    out.push(...await conversationContent(db, viewer, decision.sourceConversationId, { aroundMessageId: decision.sourceMessageId }));
  }
  if (decision.sourcePageId) out.push(...await pageContent(db, viewer, decision.sourcePageId, { maxChars: 6_000 }));
  for (const id of related) {
    const card = cards.get(id);
    if (card) out.push(decisionSource(card));
  }
  return out;
}

async function discussionContent(db: Db, workspaceId: string, discussionId: string): Promise<Candidate[]> {
  const discussion = await db.discussion.findFirst({
    where: { id: discussionId, workspaceId },
    select: {
      id: true, title: true, body: true, createdAt: true, updatedAt: true, author: { select: { name: true, username: true } },
      comments: { orderBy: { createdAt: "asc" }, take: SCOPE_COMMENTS, select: { id: true, body: true, createdAt: true, updatedAt: true, author: { select: { name: true, username: true } } } },
    },
  });
  if (!discussion) return [];
  const label = (user: { name: string | null; username: string }) => user.name?.trim() || user.username;
  return [
    {
      type: "discussion", refId: discussion.id, workspaceId, title: discussion.title, place: "Discussion", author: label(discussion.author),
      date: discussion.createdAt, updatedAt: discussion.updatedAt, text: `${discussion.title}\n${trimTo(discussion.body, EXCERPT_CHARS * 2)}`,
      href: sourceHref("discussion", { workspaceId, id: discussion.id }),
    },
    ...discussion.comments.map((comment): Candidate => ({
      type: "comment", refId: comment.id, workspaceId, title: discussion.title, place: `Reply in “${discussion.title}”`, author: label(comment.author),
      date: comment.createdAt, updatedAt: comment.updatedAt, text: trimTo(comment.body, EXCERPT_CHARS),
      href: sourceHref("comment", { workspaceId, id: comment.id, discussionId: discussion.id }),
    })),
  ];
}

// A conversation's messages (eligible only): those matching the question,
// or around a message, or the latest. [] when not eligible.
async function conversationContent(
  db: Db,
  viewer: { userId: string; terms: AiTerms },
  conversationId: string,
  options: { query?: string; aroundMessageId?: string },
): Promise<Candidate[]> {
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, ...eligibleConversationWhere(viewer.userId, viewer.terms) },
    select: { id: true, workspaceId: true, kind: true, name: true },
  });
  if (!conversation) return [];
  const place = conversation.kind === "PUBLIC_CHANNEL" || conversation.kind === "PRIVATE_CHANNEL" ? `#${conversation.name ?? "channel"}` : conversation.kind === "DIRECT" ? "Direct message" : "Group message";
  const visible: Prisma.MessageWhereInput = { conversationId: conversation.id, deletedAt: null, kind: { not: "SYSTEM" } };
  const select = { id: true, body: true, authorLabel: true, createdAt: true, updatedAt: true } as const;
  let rows: Array<{ id: string; body: string; authorLabel: string; createdAt: Date; updatedAt: Date }> = [];
  const tsquery = options.query ? buildAnswerTsQuery(options.query) : null;
  if (tsquery) {
    const ids = await db.$queryRaw<Array<{ id: string }>>`
      SELECT msg."id" FROM "Message" msg
      WHERE msg."conversationId" = ${conversation.id} AND msg."deletedAt" IS NULL AND msg."kind" <> 'SYSTEM'
        AND msg."searchVector" @@ to_tsquery('simple', ${tsquery})
      ORDER BY ts_rank_cd(msg."searchVector", to_tsquery('simple', ${tsquery}), 32) DESC, msg."createdAt" DESC
      LIMIT ${CHANNEL_EXCERPTS}`;
    if (ids.length) rows = await db.message.findMany({ where: { ...visible, id: { in: ids.map((row) => row.id) } }, select, orderBy: { createdAt: "asc" } });
  }
  if (!rows.length && options.aroundMessageId) {
    const anchor = await db.message.findFirst({ where: { ...visible, id: options.aroundMessageId }, select: { createdAt: true } });
    if (anchor) {
      const [before, after, replies] = await Promise.all([
        db.message.findMany({ where: { ...visible, createdAt: { lte: anchor.createdAt } }, select, orderBy: { createdAt: "desc" }, take: 6 }),
        db.message.findMany({ where: { ...visible, createdAt: { gt: anchor.createdAt } }, select, orderBy: { createdAt: "asc" }, take: 5 }),
        db.message.findMany({ where: { ...visible, replyToId: options.aroundMessageId }, select, orderBy: { createdAt: "asc" }, take: 10 }),
      ]);
      const byId = new Map([...before.reverse(), ...after, ...replies].map((row) => [row.id, row]));
      rows = [...byId.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    }
  }
  if (!rows.length && !options.aroundMessageId) {
    rows = (await db.message.findMany({ where: visible, select, orderBy: { createdAt: "desc" }, take: CHANNEL_EXCERPTS })).reverse();
  }
  return rows.map((row) => ({
    type: "message", refId: row.id, workspaceId: conversation.workspaceId, title: place, place, author: row.authorLabel,
    date: row.createdAt, updatedAt: row.updatedAt, text: trimTo(row.body, EXCERPT_CHARS),
    href: sourceHref("message", { workspaceId: conversation.workspaceId, id: row.id, conversationId: conversation.id }),
  }));
}

// A page's text in blocks of about 2,000 characters (up to 20,000). [] when
// not eligible.
async function pageContent(db: Db, viewer: { userId: string; terms: AiTerms }, pageId: string, options: { maxChars?: number } = {}): Promise<Candidate[]> {
  const page = await db.page.findFirst({
    where: { id: pageId, ...eligiblePageWhere(viewer.userId, viewer.terms) },
    select: { id: true, workspaceId: true, title: true, plainText: true, createdByLabel: true, createdAt: true, lastEditedAt: true, updatedAt: true },
  });
  if (!page) return [];
  const title = pageTitleOrUntitled(page.title);
  const text = page.plainText.slice(0, options.maxChars ?? SCOPE_PAGE_CHARS);
  const blocks: string[] = [];
  let current = "";
  for (const paragraph of text.split(/\n+/)) {
    if (current && current.length + paragraph.length > SCOPE_BLOCK_CHARS) { blocks.push(current); current = ""; }
    current = current ? `${current}\n${paragraph}` : paragraph;
  }
  if (current.trim()) blocks.push(current);
  const updatedAt = page.lastEditedAt ?? page.updatedAt;
  // Each block is its own source; refIds stay unique per block for the pack.
  return (blocks.length ? blocks : [title]).map((block, index) => ({
    type: "page", refId: index === 0 ? page.id : `${page.id}#${index}`, workspaceId: page.workspaceId, title, place: "Page",
    author: page.createdByLabel, date: page.createdAt, updatedAt, text: block,
    href: sourceHref("page", { workspaceId: page.workspaceId, id: page.id }),
  }));
}

// A page: its text first, then the decisions proposed from it.
export async function pageScope(db: Db, viewer: { userId: string; terms: AiTerms }, pageId: string): Promise<Candidate[]> {
  const content = await pageContent(db, viewer, pageId);
  if (!content.length) return [];
  const decisions = await db.decision.findMany({ where: { sourcePageId: pageId, deletedAt: null }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 10 });
  const cards = await loadDecisionCards(db, decisions.map((row) => row.id));
  return [...content, ...decisions.map((row) => cards.get(row.id)).filter((card) => card !== undefined).map((card) => decisionSource(card))];
}

// A channel: its messages matching the question (or the latest), then the
// decisions promoted from it.
export async function channelScope(db: Db, viewer: { userId: string; terms: AiTerms }, conversationId: string, query: string): Promise<Candidate[]> {
  const messages = await conversationContent(db, viewer, conversationId, { query });
  const eligible = await db.conversation.count({ where: { id: conversationId, ...eligibleConversationWhere(viewer.userId, viewer.terms) } });
  if (!eligible) return [];
  const decisions = await db.decision.findMany({ where: { sourceConversationId: conversationId, deletedAt: null }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 10 });
  const cards = await loadDecisionCards(db, decisions.map((row) => row.id));
  return [...decisions.map((row) => cards.get(row.id)).filter((card) => card !== undefined).map((card) => decisionSource(card)), ...messages];
}

// The ref of a scope's own item, for de-duplication and the FR-30 check.
export function scopeRef(kind: "decision" | "page" | "channel", id: string): { type: SourceType; refId: string } | null {
  if (kind === "decision") return { type: "decision", refId: id };
  if (kind === "page") return { type: "page", refId: id };
  return null;
}
