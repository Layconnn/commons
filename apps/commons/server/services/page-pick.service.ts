import type { PagePickTargetsInput, PickTarget, PickTargetKind } from "@repo/validators/page";

import { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { readablePageFilter } from "../pages/page.access";
import { getMembershipRole } from "./workspace.access";

// The [[ picker (knowledge FRD, FR-18, F5): pages, decisions and discussions
// the member can read, by title (or question). Pages go through
// readablePageFilter, so someone else's private page, a template or a page in
// the trash never shows (NFR-2, NFR-7); the page being edited is left out.
// Title matches that start with the query come first, then the most recently
// edited. An empty query lists recent items.

type PageRow = { id: string; title: string; icon: string | null; access: string; parent_title: string | null; database_title: string | null; prefix: boolean };

// LIKE wildcards in the query are literal.
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (match) => `\\${match}`);

const untitled = (title: string) => title.trim() || "Untitled";

function pageHint(row: PageRow): string | null {
  if (row.database_title !== null) return untitled(row.database_title);
  if (row.parent_title !== null) return untitled(row.parent_title);
  return row.access === "PRIVATE" ? "Private" : null;
}

const STATUS_HINT: Record<string, string> = { PROPOSED: "Proposed", DECIDED: "Decided", SUPERSEDED: "Superseded" };

async function pickPages(userId: string, input: PagePickTargetsInput): Promise<PickTarget[]> {
  const contains = `%${escapeLike(input.query)}%`;
  const prefix = `${escapeLike(input.query)}%`;
  const rows = await prisma.$queryRaw<PageRow[]>`
    SELECT p."id", p."title", p."icon", p."access"::text AS "access",
      parent."title" AS "parent_title", db."title" AS "database_title",
      (p."title" ILIKE ${prefix}) AS "prefix"
    FROM "Page" p
    LEFT JOIN "Page" parent ON parent."id" = p."parentId"
    LEFT JOIN "Page" db ON db."id" = p."databaseId"
    WHERE p."workspaceId" = ${input.workspaceId}
      AND ${readablePageFilter(userId, {}, "p")}
      ${input.pageId ? Prisma.sql`AND p."id" <> ${input.pageId}` : Prisma.empty}
      ${input.query ? Prisma.sql`AND p."title" ILIKE ${contains}` : Prisma.empty}
    ORDER BY "prefix" DESC, p."lastEditedAt" DESC NULLS LAST, p."createdAt" DESC
    LIMIT ${input.take}
  `;
  return rows.map((row) => ({ kind: "page" as const, id: row.id, title: untitled(row.title), icon: row.icon, hint: pageHint(row) }));
}

async function pickDecisions(input: PagePickTargetsInput): Promise<PickTarget[]> {
  const rows = await prisma.decision.findMany({
    where: { workspaceId: input.workspaceId, deletedAt: null, ...(input.query ? { question: { contains: input.query, mode: "insensitive" as const } } : {}) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: input.take,
    select: { id: true, question: true, status: true },
  });
  return rows.map((row) => ({ kind: "decision" as const, id: row.id, title: row.question, icon: null, hint: STATUS_HINT[row.status] ?? null }));
}

async function pickDiscussions(input: PagePickTargetsInput): Promise<PickTarget[]> {
  const rows = await prisma.discussion.findMany({
    where: { workspaceId: input.workspaceId, ...(input.query ? { title: { contains: input.query, mode: "insensitive" as const } } : {}) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: input.take,
    select: { id: true, title: true },
  });
  return rows.map((row) => ({ kind: "discussion" as const, id: row.id, title: row.title, icon: null, hint: null }));
}

// Prefix matches first within each kind is already the query's order; across
// kinds the list keeps pages, then decisions, then discussions, each capped.
export const pagePickService = {
  async pickTargets(userId: string, input: PagePickTargetsInput): Promise<PickTarget[]> {
    if (!(await getMembershipRole(input.workspaceId, userId))) throw new AppError("NOT_FOUND", "Workspace not found.");
    const kinds = new Set<PickTargetKind>(input.kinds ?? ["page", "decision", "discussion"]);
    const [pages, decisions, discussions] = await Promise.all([
      kinds.has("page") ? pickPages(userId, input) : [],
      kinds.has("decision") ? pickDecisions(input) : [],
      kinds.has("discussion") ? pickDiscussions(input) : [],
    ]);
    return [...pages, ...decisions, ...discussions];
  },
};
