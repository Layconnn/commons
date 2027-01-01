import type { PageViewer } from "@repo/validators/page";

import { Prisma, type PageAccess, type PageKind, type WorkspaceRole } from "../../app/generated/prisma/client";
import { NO_ACCESS, pagePermissions } from "../../lib/pages/permissions";
import { AppError } from "../errors/app-error";
import { fullMemberSql, hasFullMember } from "../enterprise/membership";
import { guestPageAccess, guestPageGrantSql, guestPageWhere, type GuestPageAccess } from "../guests/guest-access";

// Who may read, comment on, edit, manage and verify a page (knowledge TDD,
// "Access"; FRD Permissions, FR-5, NFR-7). Every H4 service goes through
// requirePage for one page and readablePageFilter / readablePageWhere for
// lists, search branches and projection reads. Someone else's private page,
// and any page in a workspace the caller is not in, answers NOT_FOUND (never
// FORBIDDEN, which would confirm it exists; NFR-2).
//
// A database row takes its access from its database: the database's access,
// creator, owner and page editors decide, and trashing either hides the row.

type Db = Prisma.TransactionClient;

export type PageAccessMode = "read" | "comment" | "edit" | "manage" | "verify";

export const PAGE_NOT_FOUND = "Page not found.";
export const PAGE_IN_TRASH = "This page is in the trash.";
const REFUSED: Record<Exclude<PageAccessMode, "read">, string> = {
  comment: "You can't comment on this page.",
  edit: "You can only read this page.",
  manage: "Only the page's owner or a workspace manager can do this.",
  verify: "Only the page's owner or a workspace manager can verify it.",
};

export type AccessiblePage = {
  id: string;
  workspaceId: string;
  kind: PageKind;
  title: string;
  icon: string | null;
  access: PageAccess;
  parentId: string | null;
  databaseId: string | null;
  createdById: string | null;
  ownerId: string | null;
  isTemplate: boolean;
  archivedAt: Date | null;
  // The caller's workspace role and what they may do.
  role: WorkspaceRole;
  viewer: PageViewer;
};

const accessSelect = {
  id: true, workspaceId: true, kind: true, title: true, icon: true, access: true, parentId: true, databaseId: true,
  createdById: true, ownerId: true, isTemplate: true, archivedAt: true,
} as const;

function allowed(viewer: PageViewer, mode: PageAccessMode): boolean {
  if (mode === "read") return viewer.canRead;
  if (mode === "comment") return viewer.canComment;
  if (mode === "edit") return viewer.canEdit;
  if (mode === "manage") return viewer.canManage;
  return viewer.canVerify;
}

// What a guest may do with a page shared with them: read, and comment when
// granted; never edit, manage, trash or verify (H7 FR-20).
function guestPageViewer(grant: GuestPageAccess | null): PageViewer {
  return { ...NO_ACCESS, canRead: grant !== null, canComment: grant?.access === "COMMENT" };
}

// The page with the caller's permissions, or NOT_FOUND / FORBIDDEN.
export async function requirePage(db: Db, userId: string, pageId: string, mode: PageAccessMode, options: { workspaceId?: string } = {}): Promise<AccessiblePage> {
  const page = await db.page.findUnique({
    where: { id: pageId },
    select: {
      ...accessSelect,
      editors: { where: { userId }, select: { userId: true } },
      // membership: guest-aware (a guest needs a grant, checked below)
      workspace: { select: { members: { where: { userId }, select: { role: true } } } },
      database: { select: { ...accessSelect, editors: { where: { userId }, select: { userId: true } } } },
    },
  });
  if (!page || (options.workspaceId && page.workspaceId !== options.workspaceId)) throw new AppError("NOT_FOUND", PAGE_NOT_FOUND);
  const role = page.workspace.members[0]?.role ?? null; // membership: guest-aware
  if (!role) throw new AppError("NOT_FOUND", PAGE_NOT_FOUND);
  // A row answers to its database.
  const governing = page.database ?? page;
  const archived = Boolean(page.archivedAt || page.database?.archivedAt);
  // H7 slot (guest hook, row 4): a guest reads, or reads and comments on, a
  // page shared with them; everything else answers NOT_FOUND (FR-20).
  const viewer = role === "GUEST" ? guestPageViewer(archived ? null : await guestPageAccess(db, userId, page.id)) : pagePermissions({
    access: governing.access,
    createdById: governing.createdById,
    ownerId: governing.ownerId,
    isTemplate: governing.isTemplate,
    archived,
    role,
    isEditor: governing.editors.length > 0,
  }, userId);
  if (!viewer.canRead) throw new AppError("NOT_FOUND", PAGE_NOT_FOUND);
  if (!allowed(viewer, mode)) {
    if (archived && (mode === "edit" || mode === "comment")) throw new AppError("FORBIDDEN", PAGE_IN_TRASH);
    throw new AppError("FORBIDDEN", REFUSED[mode as Exclude<PageAccessMode, "read">]);
  }
  return {
    id: page.id,
    workspaceId: page.workspaceId,
    kind: page.kind,
    title: page.title,
    icon: page.icon,
    access: governing.access,
    parentId: page.parentId,
    databaseId: page.databaseId,
    createdById: page.createdById,
    ownerId: page.ownerId,
    isTemplate: page.isTemplate,
    archivedAt: page.archivedAt ?? page.database?.archivedAt ?? null,
    role,
    viewer,
  };
}

// Whether the caller may read it, without throwing (tokens, notifications, links).
export async function canReadPage(db: Db, userId: string, pageId: string): Promise<boolean> {
  try {
    await requirePage(db, userId, pageId, "read");
    return true;
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return false;
    throw error;
  }
}

// Of these users, the ones who can read the page (notification recipients, FR-71).
export async function readersAmong(db: Db, pageId: string, userIds: readonly string[]): Promise<string[]> {
  const readers: string[] = [];
  for (const userId of new Set(userIds)) {
    if (await canReadPage(db, userId, pageId)) readers.push(userId);
  }
  return readers;
}

export type ReadableOptions = {
  // Include workspace templates (they are left out of the tree and search, FR-25).
  templates?: boolean;
  // Include pages in the trash (the Trash filter, restore).
  trashed?: boolean;
};

// The SQL condition every raw read of pages uses (NFR-7): the caller is a
// member of the page's workspace, the page is not someone else's private
// page, a row's database is not either, and, unless asked, no templates and
// nothing in the trash. alias is the Page table's alias in the query.
export function readablePageFilter(userId: string, options: ReadableOptions = {}, alias = "p"): Prisma.Sql {
  const p = Prisma.raw(`"${alias.replace(/"/g, "")}"`);
  const parts: Prisma.Sql[] = [
    fullMemberSql(userId, Prisma.sql`${p}."workspaceId"`),
    Prisma.sql`(${p}."access" <> 'PRIVATE' OR ${p}."createdById" = ${userId})`,
    Prisma.sql`(${p}."databaseId" IS NULL OR EXISTS (
      SELECT 1 FROM "Page" pd WHERE pd."id" = ${p}."databaseId"
        AND (pd."access" <> 'PRIVATE' OR pd."createdById" = ${userId})
        ${options.trashed ? Prisma.empty : Prisma.sql`AND pd."archivedAt" IS NULL`}
    ))`,
  ];
  if (!options.templates) parts.push(Prisma.sql`NOT ${p}."isTemplate"`);
  if (!options.trashed) parts.push(Prisma.sql`${p}."archivedAt" IS NULL`);
  // H7 slot (guest hook, row 4): pages shared with a guest (never templates or trash).
  return Prisma.sql`((${Prisma.join(parts, " AND ")}) OR (${guestPageGrantSql(userId, alias)} AND NOT ${p}."isTemplate" AND ${p}."archivedAt" IS NULL))`;
}

// The same condition for Prisma queries.
export function readablePageWhere(userId: string, options: ReadableOptions = {}): Prisma.PageWhereInput {
  const notPrivateOfOthers = (extra: Prisma.PageWhereInput = {}): Prisma.PageWhereInput => ({
    OR: [{ access: { not: "PRIVATE" } }, { createdById: userId }],
    ...extra,
  });
  const member: Prisma.PageWhereInput = {
    workspace: { members: hasFullMember(userId) },
    AND: [
      notPrivateOfOthers(),
      { OR: [{ databaseId: null }, { database: notPrivateOfOthers(options.trashed ? {} : { archivedAt: null }) }] },
    ],
    ...(options.templates ? {} : { isTemplate: false }),
    ...(options.trashed ? {} : { archivedAt: null }),
  };
  // H7 slot (guest hook, row 4): the same as readablePageFilter. Nested in AND,
  // so a caller that spreads this beside its own conditions keeps both.
  return { AND: [{ OR: [member, { ...guestPageWhere(userId), isTemplate: false, archivedAt: null }] }] };
}
