import type { SearchInput, SearchResultType } from "@repo/validators/search";
import type { TaskStatusValue } from "@repo/validators/task";
import { Prisma } from "../../app/generated/prisma/client";

import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { conversationLabel } from "../../lib/realtime/labels";
import { prisma } from "../db/prisma";
import { readablePageFilter } from "../pages/page.access";
import { projectSearchBranch, taskResultDetails, taskSearchBranch } from "./search.work";
import { notHeldSql } from "../two-step/context";

// Full-text search over discussions, comments, decisions, messages and pages with PostgreSQL.
// Callers see only types and plain results, so a dedicated search engine can
// replace this module later without touching the router or the UI (NFR-5).

// Stored, generated tsvector columns with GIN indexes
// (prisma/migrations/20261123_search_indexes): matching uses the index and
// ranking reads the precomputed vector.
const DISCUSSION_VECTOR = Prisma.sql`d."searchVector"`;
const COMMENT_VECTOR = Prisma.sql`c."searchVector"`;
const DECISION_VECTOR = Prisma.sql`x."searchVector"`;
const MESSAGE_VECTOR = Prisma.sql`msg."searchVector"`;
const PAGE_VECTOR = Prisma.sql`pg."searchVector"`;
// Verified pages (not expired) rank higher (knowledge FR-12).
const VERIFIED_BOOST = 1.2;
// ts_headline reads at most this much of a page's text.
const PAGE_SNIPPET_SOURCE = 20_000;

// Decisions first, then discussions, then comments (FR-11).
// Messages (real time FR-28) rank below replies.
// PAGE (knowledge FR-12): pages and database rows; verified pages rank ×1.2 on top.
// TASK and PROJECT (work FR-13, FR-30): tasks (row 2; a key ranks first) and projects (row 5).
const BOOST: Record<SearchResultType, number> = { DECISION: 2, DISCUSSION: 1.4, COMMENT: 1, MESSAGE: 0.9, PAGE: 1.2, TASK: 1.3, PROJECT: 1.1 };

// Snippet highlight markers: control characters never typed in content.
export const HIGHLIGHT_START = "\u0002";
export const HIGHLIGHT_END = "\u0003";
const SNIPPET_LIMIT = 160;
const MAX_OFFSET = 500;

export type SearchResult = {
  type: SearchResultType;
  id: string;
  workspace: { id: string; name: string };
  // A comment's title is its discussion's title.
  title: string;
  // Matched words are wrapped in HIGHLIGHT_START and HIGHLIGHT_END.
  snippet: string;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED" | null;
  author: string;
  discussionId: string | null;
  // A message's conversation (real time FR-28); null for other types.
  conversationId: string | null;
  // How many files the result has (file uploads PRD, FR-10).
  files: number;
  updatedAt: Date;
  // A page's icon, location and verified badge (knowledge FR-12); null for other types.
  page: { icon: string | null; location: string | null; verified: boolean } | null;
  // A task's key and status (work FR-13); null for other types.
  task?: { key: string; status: TaskStatusValue } | null;
};

// Shared with the answer query builder (server/ai/retrieve.ts, H6 FR-14).
export const termsOf = (text: string) => (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []);

// Turns what a person types into a to_tsquery expression. Every term is
// reduced to letters, digits and underscores, so no input can inject tsquery
// syntax. Words must all match; "quoted phrases" match in order; -word
// excludes; the last plain word matches as a prefix while typing (FR-10).
// Returns null when nothing positive is left to search for.
export function buildTsQuery(input: string): string | null {
  const positive: string[] = [];
  const negative: string[] = [];
  let lastPlain = -1;
  for (const match of input.matchAll(/"([^"]*)"|(-?)([^\s"]+)/g)) {
    const [, phrase, minus, word] = match;
    if (phrase !== undefined) {
      const terms = termsOf(phrase);
      if (terms.length) positive.push(terms.length > 1 ? `(${terms.join(" <-> ")})` : terms[0]!);
      continue;
    }
    const terms = termsOf(word ?? "");
    if (!terms.length) continue;
    // "next.js" becomes the phrase next <-> js rather than two loose words.
    const term = terms.length > 1 ? `(${terms.join(" <-> ")})` : terms[0]!;
    if (minus) {
      negative.push(`!${term}`);
    } else {
      positive.push(term);
      lastPlain = terms.length === 1 ? positive.length - 1 : -1;
    }
  }
  if (!positive.length) return null;
  if (lastPlain === positive.length - 1) positive[lastPlain] = `${positive[lastPlain]}:*`;
  return [...positive, ...negative].join(" & ");
}

function encodeCursor(offset: number) {
  return Buffer.from(String(offset)).toString("base64url");
}
function decodeCursor(cursor: string | undefined) {
  if (!cursor) return 0;
  const offset = Number(Buffer.from(cursor, "base64url").toString());
  return Number.isInteger(offset) && offset >= 0 && offset <= MAX_OFFSET ? offset : 0;
}

// File counts for a page of results, by result id.
async function fileCounts(rows: Array<{ type: string; id: string }>) {
  const ids = (type: string) => rows.filter((row) => row.type === type).map((row) => row.id);
  const [discussions, comments, decisions, messages] = await Promise.all([
    prisma.attachment.groupBy({ by: ["discussionId"], where: { discussionId: { in: ids("DISCUSSION") } }, _count: true }),
    prisma.attachment.groupBy({ by: ["commentId"], where: { commentId: { in: ids("COMMENT") } }, _count: true }),
    prisma.attachment.groupBy({ by: ["decisionId"], where: { decisionId: { in: ids("DECISION") } }, _count: true }),
    prisma.attachment.groupBy({ by: ["messageId"], where: { messageId: { in: ids("MESSAGE") } }, _count: true }),
  ]);
  return new Map<string, number>([
    ...discussions.map((row) => [row.discussionId!, row._count] as const),
    ...comments.map((row) => [row.commentId!, row._count] as const),
    ...decisions.map((row) => [row.decisionId!, row._count] as const),
    ...messages.map((row) => [row.messageId!, row._count] as const),
  ]);
}

// Direct and group messages are titled by their people, as in the sidebar
// ("Ada Lovelace", "Ada, Sam and Lin"); the searcher is a participant of each.
async function directTitles(userId: string, conversationIds: string[]): Promise<Map<string, string>> {
  if (!conversationIds.length) return new Map();
  const rows = await prisma.conversation.findMany({
    where: { id: { in: conversationIds } },
    select: { id: true, kind: true, members: { select: { userId: true, membership: { select: { user: { select: { name: true, username: true } } } } } } },
  });
  return new Map(rows.map((row) => {
    const people = row.members.map((member) => ({ id: member.userId, label: member.membership.user.name?.trim() || member.membership.user.username }));
    const self = people.find((person) => person.id === userId) ?? null;
    return [row.id, conversationLabel({ kind: row.kind, name: null, others: people.filter((person) => person.id !== userId), self })] as const;
  }));
}

// Icons, locations and verified badges for the pages on a page of results.
// The searcher can read each of them (the PAGE branch checked), and a
// readable page's parent is never someone else's private page.
async function pageDetails(ids: string[]): Promise<Map<string, NonNullable<SearchResult["page"]>>> {
  if (!ids.length) return new Map();
  const today = new Date(new Date().toISOString().slice(0, 10));
  const rows = await prisma.page.findMany({
    where: { id: { in: ids } },
    select: { id: true, icon: true, access: true, verifiedUntil: true, parent: { select: { title: true } }, database: { select: { title: true } } },
  });
  return new Map(rows.map((row) => [row.id, {
    icon: row.icon,
    location: row.database ? pageTitleOrUntitled(row.database.title) : row.parent ? pageTitleOrUntitled(row.parent.title) : row.access === "PRIVATE" ? "Private" : null,
    verified: Boolean(row.verifiedUntil && row.verifiedUntil > today),
  }] as const));
}

// Keeps a snippet short without cutting a highlight in half.
export function trimSnippet(snippet: string, limit = SNIPPET_LIMIT): string {
  const plainLength = snippet.replaceAll(HIGHLIGHT_START, "").replaceAll(HIGHLIGHT_END, "").length;
  if (plainLength <= limit) return snippet.trim();
  let visible = 0;
  let out = "";
  let open = false;
  for (const char of snippet) {
    if (char === HIGHLIGHT_START) { open = true; out += char; continue; }
    if (char === HIGHLIGHT_END) { open = false; out += char; continue; }
    if (visible >= limit && !open) break;
    out += char;
    visible++;
  }
  if (open) out += HIGHLIGHT_END;
  return `${out.trimEnd()}…`;
}

type Row = {
  type: SearchResultType; id: string; workspace_id: string; workspace_name: string; title: string;
  snippet: string | null; status: SearchResult["status"]; author: string; discussion_id: string | null;
  conversation_id: string | null; conversation_kind: string | null; updated_at: Date; rank: number;
};

export const searchService = {
  async query(userId: string, input: SearchInput): Promise<{ items: SearchResult[]; nextCursor: string | null }> {
    // Every branch of the UNION names its columns, because the first branch to
    // run sets the names and filters decide which branch comes first.
    // Too short to be useful, or nothing positive to look for: no database work (FR-15).
    if (input.query.replace(/\s+/g, "").length < 2) return { items: [], nextCursor: null };
    const tsquery = buildTsQuery(input.query);
    if (!tsquery) return { items: [], nextCursor: null };

    const offset = decodeCursor(input.cursor);
    const wanted = new Set<SearchResultType>(input.types ?? ["DECISION", "DISCUSSION", "COMMENT", "MESSAGE", "PAGE", "TASK", "PROJECT"]);
    // A decision status filter only applies to decisions.
    if (input.status) {
      wanted.delete("DISCUSSION");
      wanted.delete("COMMENT");
      wanted.delete("MESSAGE");
      wanted.delete("PAGE");
      wanted.delete("TASK");
      wanted.delete("PROJECT");
    }
    if (!wanted.size) return { items: [], nextCursor: null };

    const scope = (alias: string) =>
      // membership: full
      Prisma.sql`JOIN "WorkspaceMember" m ON m."workspaceId" = ${Prisma.raw(`${alias}."workspaceId"`)} AND m."userId" = ${userId} AND m."role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`m."workspaceId"`)}
        JOIN "Workspace" w ON w."id" = ${Prisma.raw(`${alias}."workspaceId"`)}`;
    const commonFilters = (alias: string, authorColumn: string) => Prisma.join([
      Prisma.sql`TRUE`,
      input.workspaceId ? Prisma.sql`${Prisma.raw(`${alias}."workspaceId"`)} = ${input.workspaceId}` : Prisma.empty,
      input.authorId ? Prisma.sql`${Prisma.raw(`${alias}."${authorColumn}"`)} = ${input.authorId}` : Prisma.empty,
      input.updatedAfter ? Prisma.sql`${Prisma.raw(`${alias}."updatedAt"`)} >= ${input.updatedAfter}` : Prisma.empty,
    ].filter((part) => part !== Prisma.empty), " AND ");

    const parts: Prisma.Sql[] = [];
    if (wanted.has("DECISION")) {
      parts.push(Prisma.sql`
        SELECT 'DECISION'::text AS type, x."id", w."id" AS workspace_id, w."name" AS workspace_name,
          x."question" AS title,
          coalesce(nullif(concat_ws(' ', x."outcome", x."rationale", x."alternatives", x."followUp"), ''), x."question") AS snippet_source,
          x."status"::text AS status, x."createdByLabel" AS author, x."sourceDiscussionId" AS discussion_id,
          NULL::text AS conversation_id, NULL::text AS conversation_kind, x."updatedAt" AS updated_at, ts_rank_cd(${DECISION_VECTOR}, q.query, 32) * ${BOOST.DECISION} AS rank
        FROM "Decision" x CROSS JOIN q ${scope("x")}
        WHERE x."deletedAt" IS NULL AND ${DECISION_VECTOR} @@ q.query AND ${commonFilters("x", "createdById")}
          ${input.status ? Prisma.sql`AND x."status"::text = ${input.status}` : Prisma.empty}`);
    }
    if (wanted.has("DISCUSSION")) {
      parts.push(Prisma.sql`
        SELECT 'DISCUSSION'::text AS type, d."id", w."id" AS workspace_id, w."name" AS workspace_name, d."title" AS title,
          d."body" AS snippet_source,
          NULL::text AS status, coalesce(nullif(trim(u."name"), ''), u."username") AS author, d."id" AS discussion_id,
          NULL::text AS conversation_id, NULL::text AS conversation_kind, d."updatedAt" AS updated_at, ts_rank_cd(${DISCUSSION_VECTOR}, q.query, 32) * ${BOOST.DISCUSSION} AS rank
        FROM "Discussion" d CROSS JOIN q ${scope("d")} JOIN "User" u ON u."id" = d."authorId"
        WHERE ${DISCUSSION_VECTOR} @@ q.query AND ${commonFilters("d", "authorId")}`);
    }
    if (wanted.has("COMMENT")) {
      parts.push(Prisma.sql`
        SELECT 'COMMENT'::text AS type, c."id", w."id" AS workspace_id, w."name" AS workspace_name, pd."title" AS title,
          c."body" AS snippet_source,
          NULL::text AS status, coalesce(nullif(trim(u."name"), ''), u."username") AS author, c."discussionId" AS discussion_id,
          NULL::text AS conversation_id, NULL::text AS conversation_kind, c."updatedAt" AS updated_at, ts_rank_cd(${COMMENT_VECTOR}, q.query, 32) * ${BOOST.COMMENT} AS rank
        FROM "Comment" c CROSS JOIN q ${scope("c")} JOIN "User" u ON u."id" = c."authorId"
          JOIN "Discussion" pd ON pd."id" = c."discussionId"
        WHERE ${COMMENT_VECTOR} @@ q.query AND ${commonFilters("c", "authorId")}`);
    }
    // Messages the searcher can see (real time FR-28, NFR-2): public channels
    // of their workspaces, and private channels, direct and group messages
    // they take part in. Deleted messages and system lines never match.
    if (wanted.has("MESSAGE")) {
      parts.push(Prisma.sql`
        SELECT 'MESSAGE'::text AS type, msg."id", w."id" AS workspace_id, w."name" AS workspace_name,
          CASE WHEN cv."kind" IN ('PUBLIC_CHANNEL', 'PRIVATE_CHANNEL') THEN '#' || cv."name" ELSE '' END AS title,
          msg."body" AS snippet_source,
          NULL::text AS status, coalesce(nullif(trim(u."name"), ''), u."username", msg."authorLabel") AS author, NULL::text AS discussion_id,
          cv."id" AS conversation_id, cv."kind"::text AS conversation_kind, msg."updatedAt" AS updated_at,
          ts_rank_cd(${MESSAGE_VECTOR}, q.query, 32) * ${BOOST.MESSAGE} AS rank
        FROM "Message" msg CROSS JOIN q ${scope("msg")}
          JOIN "Conversation" cv ON cv."id" = msg."conversationId"
          LEFT JOIN "User" u ON u."id" = msg."authorId"
        WHERE ${MESSAGE_VECTOR} @@ q.query AND msg."deletedAt" IS NULL AND msg."kind" <> 'SYSTEM'
          AND (cv."kind" = 'PUBLIC_CHANNEL' OR EXISTS (
            SELECT 1 FROM "ConversationMember" cm WHERE cm."conversationId" = cv."id" AND cm."userId" = ${userId}
          ))
          AND ${commonFilters("msg", "authorId")}`);
    }

    // Pages and database rows the searcher can read (knowledge FR-12, NFR-2):
    // readablePageFilter leaves out someone else's private pages, pages in
    // workspaces they are not in, templates and the trash. The author filter
    // means the page's creator; "updated" means the last edit.
    if (wanted.has("PAGE")) {
      parts.push(Prisma.sql`
        SELECT 'PAGE'::text AS type, pg."id", w."id" AS workspace_id, w."name" AS workspace_name, pg."title" AS title,
          coalesce(nullif(left(pg."plainText", ${PAGE_SNIPPET_SOURCE}::int), ''), pg."title") AS snippet_source,
          NULL::text AS status, pg."createdByLabel" AS author, NULL::text AS discussion_id,
          NULL::text AS conversation_id, NULL::text AS conversation_kind, coalesce(pg."lastEditedAt", pg."createdAt") AS updated_at,
          ts_rank_cd(${PAGE_VECTOR}, q.query, 32) * ${BOOST.PAGE}
            * CASE WHEN pg."verifiedUntil" > date_trunc('day', now() AT TIME ZONE 'UTC') THEN ${VERIFIED_BOOST}::float8 ELSE 1.0::float8 END AS rank
        FROM "Page" pg CROSS JOIN q JOIN "Workspace" w ON w."id" = pg."workspaceId"
        WHERE ${PAGE_VECTOR} @@ q.query AND ${readablePageFilter(userId, {}, "pg")}
          ${input.workspaceId ? Prisma.sql`AND pg."workspaceId" = ${input.workspaceId}` : Prisma.empty}
          ${input.authorId ? Prisma.sql`AND pg."createdById" = ${input.authorId}` : Prisma.empty}
          ${input.updatedAfter ? Prisma.sql`AND coalesce(pg."lastEditedAt", pg."createdAt") >= ${input.updatedAfter}` : Prisma.empty}`);
    }

    // H5 slots (search branches): work rows fill their own builder in search.work.ts; the list is complete.
    const workContext = { userId, input, scope, commonFilters };
    const taskBranch = wanted.has("TASK") ? taskSearchBranch({ ...workContext, boost: BOOST.TASK }) : null;
    if (taskBranch) parts.push(taskBranch);
    const projectBranch = wanted.has("PROJECT") ? projectSearchBranch({ ...workContext, boost: BOOST.PROJECT }) : null;
    if (projectBranch) parts.push(projectBranch);
    // /H5 slots

    if (!parts.length) return { items: [], nextCursor: null };

    // Rank and paginate first, then build snippets only for the returned page:
    // ts_headline is costly, and computing it for every match made broad
    // queries slow (about 1.5 s at p95 on 10,000 items when every item matched).
    const headlineOptions = `StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_END}, MaxWords=24, MinWords=10, ShortWord=1, MaxFragments=1`;
    const rows = await prisma.$queryRaw<Row[]>`
      WITH q AS (SELECT to_tsquery('simple', ${tsquery}) AS query),
      page AS (
        SELECT * FROM (${Prisma.join(parts, " UNION ALL ")}) results
        ORDER BY rank DESC, updated_at DESC, id DESC
        LIMIT ${input.take + 1} OFFSET ${offset}
      )
      SELECT page.type, page.id, page.workspace_id, page.workspace_name, page.title,
        ts_headline('simple', page.snippet_source, q.query, ${headlineOptions}) AS snippet,
        page.status, page.author, page.discussion_id, page.conversation_id, page.conversation_kind, page.updated_at, page.rank
      FROM page CROSS JOIN q
      ORDER BY page.rank DESC, page.updated_at DESC, page.id DESC`;

    const page = rows.slice(0, input.take);
    const next = offset + input.take;
    const direct = page.filter((row) => row.conversation_kind === "DIRECT" || row.conversation_kind === "GROUP").map((row) => row.conversation_id!);
    const [files, titles, pages, tasks] = await Promise.all([
      fileCounts(page), directTitles(userId, [...new Set(direct)]),
      pageDetails(page.filter((row) => row.type === "PAGE").map((row) => row.id)),
      taskResultDetails(page.filter((row) => row.type === "TASK").map((row) => row.id)),
    ]);
    return {
      items: page.map((row) => ({
        type: row.type,
        id: row.id,
        workspace: { id: row.workspace_id, name: row.workspace_name },
        title: row.type === "PAGE" ? pageTitleOrUntitled(row.title) : (row.conversation_id && titles.get(row.conversation_id)) || row.title,
        snippet: trimSnippet(row.snippet ?? ""),
        status: row.status,
        author: row.author,
        discussionId: row.discussion_id,
        conversationId: row.conversation_id,
        files: files.get(row.id) ?? 0,
        updatedAt: row.updated_at,
        page: row.type === "PAGE" ? pages.get(row.id) ?? null : null,
        task: row.type === "TASK" ? tasks.get(row.id) ?? null : null,
      })),
      nextCursor: rows.length > input.take && next <= MAX_OFFSET ? encodeCursor(next) : null,
    };
  },
};
