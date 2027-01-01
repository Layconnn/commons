import type { AiTerms, SourceType } from "@repo/validators/intelligence";
import { Prisma } from "../../app/generated/prisma/client";

import { readablePageFilter, readablePageWhere } from "../pages/page.access";
import { hasFullMember } from "../enterprise/membership";

// Eligible sources (H6 TDD, AI core; FRD FR-13, NFR-7, NFR-13). Readable by
// the member today under H1 to H4 rules and, on free terms, not in a private
// channel, direct or group message, private page or private database. The
// digest brief uses "every member can read" instead. Retrieval and change
// collection filter in SQL with these fragments (never fetch then filter).

type Db = Prisma.TransactionClient;

const raw = (alias: string) => Prisma.raw(`"${alias.replace(/"/g, "")}"`);

// Decisions, discussions and comments: any member of their workspace.
export function memberOfWorkspaceSql(userId: string, alias: string): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM "WorkspaceMember" em WHERE em."workspaceId" = ${raw(alias)}."workspaceId" AND em."userId" = ${userId})`;
}

// A conversation's messages. Free: public channels only. Paid: the search
// rule (public channels, or conversations the member takes part in).
export function eligibleConversationSql(userId: string, terms: AiTerms, alias = "cv"): Prisma.Sql {
  const cv = raw(alias);
  const member = memberOfWorkspaceSql(userId, alias);
  if (terms === "free") return Prisma.sql`(${cv}."kind" = 'PUBLIC_CHANNEL' AND ${member})`;
  return Prisma.sql`(${member} AND (${cv}."kind" = 'PUBLIC_CHANNEL' OR EXISTS (
    SELECT 1 FROM "ConversationMember" ecm WHERE ecm."conversationId" = ${cv}."id" AND ecm."userId" = ${userId}
  )))`;
}

// A message: visible (not deleted, not a system line) in an eligible conversation.
export function eligibleMessageSql(userId: string, terms: AiTerms, alias = "msg", conversationAlias = "cv"): Prisma.Sql {
  const msg = raw(alias);
  return Prisma.sql`(${msg}."deletedAt" IS NULL AND ${msg}."kind" <> 'SYSTEM' AND ${eligibleConversationSql(userId, terms, conversationAlias)})`;
}

// A page: readable (readablePageFilter) and, on free terms, not private and
// not a row of a private database.
export function eligiblePageSql(userId: string, terms: AiTerms, alias = "pg"): Prisma.Sql {
  const pg = raw(alias);
  const readable = readablePageFilter(userId, {}, alias);
  if (terms === "paid") return readable;
  return Prisma.sql`(${readable} AND ${pg}."access" <> 'PRIVATE' AND (${pg}."databaseId" IS NULL OR EXISTS (
    SELECT 1 FROM "Page" epd WHERE epd."id" = ${pg}."databaseId" AND epd."access" <> 'PRIVATE'
  )))`;
}

// "Every member can read" for the digest brief (FR-13, FR-43).
export function digestEligibleMessageSql(alias = "msg", conversationAlias = "cv"): Prisma.Sql {
  const msg = raw(alias);
  return Prisma.sql`(${msg}."deletedAt" IS NULL AND ${msg}."kind" <> 'SYSTEM' AND ${raw(conversationAlias)}."kind" = 'PUBLIC_CHANNEL')`;
}

export function digestEligiblePageSql(alias = "pg"): Prisma.Sql {
  const pg = raw(alias);
  return Prisma.sql`(${pg}."access" IN ('WORKSPACE', 'LOCKED') AND NOT ${pg}."isTemplate" AND ${pg}."archivedAt" IS NULL
    AND (${pg}."databaseId" IS NULL OR EXISTS (
      SELECT 1 FROM "Page" epd WHERE epd."id" = ${pg}."databaseId" AND epd."access" <> 'PRIVATE' AND epd."archivedAt" IS NULL
    )))`;
}

// The same rules as Prisma conditions.
export function eligibleConversationWhere(userId: string, terms: AiTerms): Prisma.ConversationWhereInput {
  const member: Prisma.ConversationWhereInput = { workspace: { members: hasFullMember(userId) } };
  if (terms === "free") return { ...member, kind: "PUBLIC_CHANNEL" };
  return { ...member, OR: [{ kind: "PUBLIC_CHANNEL" }, { members: { some: { userId } } }] };
}

export function eligiblePageWhere(userId: string, terms: AiTerms): Prisma.PageWhereInput {
  const readable = readablePageWhere(userId);
  if (terms === "paid") return readable;
  return { AND: [readable, { access: { not: "PRIVATE" } }, { OR: [{ databaseId: null }, { database: { access: { not: "PRIVATE" } } }] }] };
}

export function digestEligiblePageWhere(): Prisma.PageWhereInput {
  return {
    access: { in: ["WORKSPACE", "LOCKED"] }, isTemplate: false, archivedAt: null,
    OR: [{ databaseId: null }, { database: { access: { not: "PRIVATE" }, archivedAt: null } }],
  };
}

type Viewer = { userId: string; terms: AiTerms } | { digestWorkspaceId: string };
type Ref = { id: string; type: SourceType; refId: string };

// The ids (S1, …) of the refs the viewer may still have sent, batched per type.
export async function readableSourceIds(db: Db, viewer: Viewer, refs: Ref[]): Promise<Set<string>> {
  // A page block's refId is "<pageId>#<n>" (retrieve.ts pageScope): the page decides.
  const baseId = (ref: Ref) => (ref.type === "page" ? ref.refId.split("#")[0]! : ref.refId);
  const byType = (type: SourceType) => [...new Set(refs.filter((ref) => ref.type === type).map(baseId))];
  const ok = new Set<string>();
  const digest = "digestWorkspaceId" in viewer ? viewer.digestWorkspaceId : null;
  const inScope: Prisma.WorkspaceWhereInput | undefined = digest ? undefined : { members: { some: { userId: (viewer as { userId: string }).userId } } };
  const workspaceFilter = digest ? { workspaceId: digest } : { workspace: inScope };
  const [decisions, discussions, comments, messages, pages] = await Promise.all([
    byType("decision").length ? db.decision.findMany({ where: { id: { in: byType("decision") }, deletedAt: null, ...workspaceFilter }, select: { id: true } }) : [],
    byType("discussion").length ? db.discussion.findMany({ where: { id: { in: byType("discussion") }, ...workspaceFilter }, select: { id: true } }) : [],
    byType("comment").length ? db.comment.findMany({ where: { id: { in: byType("comment") }, ...workspaceFilter }, select: { id: true } }) : [],
    byType("message").length ? db.message.findMany({
      where: {
        id: { in: byType("message") }, deletedAt: null, kind: { not: "SYSTEM" },
        conversation: digest ? { workspaceId: digest, kind: "PUBLIC_CHANNEL" } : eligibleConversationWhere((viewer as { userId: string }).userId, (viewer as { terms: AiTerms }).terms),
      },
      select: { id: true },
    }) : [],
    byType("page").length ? db.page.findMany({
      where: {
        id: { in: byType("page") },
        ...(digest ? { workspaceId: digest, ...digestEligiblePageWhere() } : eligiblePageWhere((viewer as { userId: string }).userId, (viewer as { terms: AiTerms }).terms)),
      },
      select: { id: true },
    }) : [],
  ]);
  const allowed = new Map<SourceType, Set<string>>([
    ["decision", new Set(decisions.map((row) => row.id))],
    ["discussion", new Set(discussions.map((row) => row.id))],
    ["comment", new Set(comments.map((row) => row.id))],
    ["message", new Set(messages.map((row) => row.id))],
    ["page", new Set(pages.map((row) => row.id))],
  ]);
  for (const ref of refs) if (allowed.get(ref.type)?.has(baseId(ref))) ok.add(ref.id);
  return ok;
}

// One item: scopes, draft sources and cached citations.
export async function isEligibleSource(db: Db, userId: string, ref: { type: SourceType; refId: string }, terms: AiTerms): Promise<boolean> {
  const ids = await readableSourceIds(db, { userId, terms }, [{ id: "S1", ...ref }]);
  return ids.has("S1");
}

// Whether the member can read the item at all (any terms): for the FR-30
// message when a readable private source is refused on free terms.
export async function isReadableSource(db: Db, userId: string, ref: { type: SourceType; refId: string }): Promise<boolean> {
  return isEligibleSource(db, userId, ref, "paid");
}
