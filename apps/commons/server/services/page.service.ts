import type {
  CreatePageInput,
  MovePageInput,
  PageBreadcrumb,
  PageInput,
  PageListInput,
  PageListItem,
  PageListResult,
  PageMeta,
  PageTree,
  PageTreeInput,
  PageTreeNode,
  PageVerification,
  SetPageAccessInput,
  SetPageEditorsInput,
  SetPageOwnerInput,
  UpdatePageInput,
} from "@repo/validators/page";
import { Prisma, type PageAccess, type WorkspaceRole } from "../../app/generated/prisma/client";

import { ERROR_COPY } from "../../lib/pages/labels";
import { MAX_DEPTH, MAX_PAGES } from "../../lib/pages/limits";
import { positionBetween } from "../../lib/pages/order";
import { toWallTime } from "../../lib/realtime/zoned";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { guestPageGrants } from "../guests/guest-access";
import { emitLive } from "../live/publish";
import { readablePageFilter, readablePageWhere, requirePage, type AccessiblePage } from "../pages/page.access";
import { emitPage, type PageAudience } from "../pages/page-live";
import { activityActorLabel, memberLabel, recordActivity } from "./activity.service";
import { getMembershipRole } from "./workspace.access";
import { fullMemberWhere } from "../enterprise/membership";
import { requireCapability } from "../enterprise/capabilities";

// Pages (knowledge FRD, F1 to F4, FR-1 to FR-11; TDD, APIs). A workspace's
// pages form one tree (parentId, fractional position); private pages form
// each creator's own tree under Private. Every read goes through requirePage
// or readablePageFilter / readablePageWhere (NFR-7), so someone else's
// private page answers NOT_FOUND and never shows in a list. Tree changes
// (create under a parent, move, trash, restore) take one advisory lock per
// workspace, so concurrent moves are applied one at a time and can never
// create a cycle or lose a page (FR-3). Non-private pages write PAGE_*
// activity events in the same transaction (FR-70), which are their live
// notices; everything else goes through emitPage, which keeps a private
// page's notices on its creator's own channel (FR-72, NFR-2).

type Tx = Prisma.TransactionClient;
type Db = Tx;

const WORKSPACE_NOT_FOUND = "Workspace not found.";
const NOT_IN_TEMPLATE = "Pages can't be added inside a template or a database.";
const PAGE_LIMIT = `This workspace has ${MAX_PAGES.toLocaleString("en-US")} pages, the most it can hold.`;
const BROWSER_PAGE = 50;
const MAX_OFFSET = 5_000;
// Recursive walks stop here even if the data were ever inconsistent.
const WALK_GUARD = MAX_DEPTH * 5;

async function requireMemberRole(workspaceId: string, userId: string): Promise<WorkspaceRole> {
  const role = await getMembershipRole(workspaceId, userId);
  if (!role) throw new AppError("NOT_FOUND", WORKSPACE_NOT_FOUND);
  return role;
}

// The tree's lock: moves, creates under a parent, trash and restore in one
// workspace happen one after another.
async function lockTree(tx: Tx, workspaceId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`page-tree:${workspaceId}`}))`;
}

const pad = (value: number) => String(value).padStart(2, "0");

// "yyyy-mm-dd" today in a time zone (UTC when the zone is unknown).
export function dayIn(now: Date, timeZone: string | null | undefined): string {
  try {
    const wall = toWallTime(now, timeZone || "UTC");
    return `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

type VerificationFields = {
  verifiedAt: Date | null;
  verifiedByLabel: string | null;
  verifiedUntil: Date | null;
  editorsSinceVerified: string[];
};

// A page's verification as everyone sees it (FR-60, FR-61): it reads "Needs
// review" from the expiry day in the owner's time zone.
export function pageVerification(page: VerificationFields, ownerTimeZone: string | null | undefined, now = new Date()): PageVerification | null {
  if (!page.verifiedAt || !page.verifiedUntil) return null;
  return {
    verifiedAt: page.verifiedAt,
    verifiedByLabel: page.verifiedByLabel ?? "a former member",
    verifiedUntil: page.verifiedUntil,
    expired: page.verifiedUntil.toISOString().slice(0, 10) <= dayIn(now, ownerTimeZone),
    editedSinceBy: page.editorsSinceVerified.length,
  };
}

// Today at 00:00 UTC: verification dates are stored that way (as in H2).
const startOfUtcDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

function audienceOf(page: Pick<AccessiblePage, "id" | "workspaceId" | "access" | "createdById" | "databaseId">, governingCreatorId?: string | null): PageAudience {
  return { id: page.id, workspaceId: page.workspaceId, access: page.access, createdById: governingCreatorId !== undefined ? governingCreatorId : page.createdById };
}

// A row answers to its database: its notices follow the database's creator.
async function audienceFor(db: Db, page: AccessiblePage): Promise<PageAudience> {
  if (!page.databaseId) return audienceOf(page);
  const database = await db.page.findUnique({ where: { id: page.databaseId }, select: { createdById: true } });
  return audienceOf(page, database?.createdById ?? null);
}

// ---------------------------------------------------------------------------
// Walking the tree
// ---------------------------------------------------------------------------

// The page and its ancestors, nearest first (depth 1 is the page).
async function ancestorsOf(db: Db, pageId: string): Promise<{ id: string; parentId: string | null; title: string; icon: string | null; depth: number }[]> {
  return db.$queryRaw`
    WITH RECURSIVE up AS (
      SELECT "id", "parentId", "title", "icon", 1 AS depth FROM "Page" WHERE "id" = ${pageId}
      UNION ALL
      SELECT p."id", p."parentId", p."title", p."icon", up.depth + 1 FROM "Page" p JOIN up ON p."id" = up."parentId" WHERE up.depth < ${WALK_GUARD}
    )
    SELECT "id", "parentId", "title", "icon", depth::int AS depth FROM up ORDER BY depth ASC`;
}

// The page and everything under it, with each one's level below it (0 for the page).
async function subtreeOf(db: Db, pageId: string): Promise<{ id: string; createdById: string | null; archivedAt: Date | null; archiveRootId: string | null; level: number }[]> {
  return db.$queryRaw`
    WITH RECURSIVE down AS (
      SELECT "id", "createdById", "archivedAt", "archiveRootId", 0 AS level FROM "Page" WHERE "id" = ${pageId}
      UNION ALL
      SELECT c."id", c."createdById", c."archivedAt", c."archiveRootId", down.level + 1 FROM "Page" c JOIN down ON c."parentId" = down."id" WHERE down.level < ${WALK_GUARD}
    )
    SELECT "id", "createdById", "archivedAt", "archiveRootId", level::int AS level FROM down`;
}

// The position after the last page in a section: a parent's children, or
// the top of the workspace tree, or the top of a member's Private.
async function positionAtEnd(db: Db, workspaceId: string, parentId: string | null, privateOf: string | null): Promise<string> {
  const last = await db.page.findFirst({
    where: {
      workspaceId, parentId, databaseId: null,
      ...(parentId ? {} : privateOf ? { access: "PRIVATE", createdById: privateOf } : { access: { not: "PRIVATE" } }),
    },
    orderBy: [{ position: "desc" }, { id: "desc" }],
    select: { position: true },
  });
  return positionBetween(last?.position ?? null, null);
}

// Between two neighbours named by id; at the end when they are not siblings there.
async function positionAmong(db: Db, input: { workspaceId: string; parentId: string | null; privateOf: string | null; movingId: string; afterId?: string | null; beforeId?: string | null }): Promise<string> {
  if (!input.afterId && !input.beforeId) return positionAtEnd(db, input.workspaceId, input.parentId, input.privateOf);
  const siblings = await db.page.findMany({
    where: {
      workspaceId: input.workspaceId, parentId: input.parentId, databaseId: null, id: { not: input.movingId }, archivedAt: null,
      ...(input.parentId ? {} : input.privateOf ? { access: "PRIVATE", createdById: input.privateOf } : { access: { not: "PRIVATE" } }),
    },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true, position: true },
  });
  const afterIndex = input.afterId ? siblings.findIndex((sibling) => sibling.id === input.afterId) : -1;
  const beforeIndex = input.beforeId ? siblings.findIndex((sibling) => sibling.id === input.beforeId) : -1;
  let before: string | null = null;
  let after: string | null = null;
  if (afterIndex >= 0) {
    before = siblings[afterIndex]!.position;
    after = siblings[afterIndex + 1]?.position ?? null;
  } else if (beforeIndex >= 0) {
    before = siblings[beforeIndex - 1]?.position ?? null;
    after = siblings[beforeIndex]!.position;
  } else {
    return positionAtEnd(db, input.workspaceId, input.parentId, input.privateOf);
  }
  // Two pages created at the same moment can share a position: then go just after.
  if (before !== null && after !== null && before >= after) return positionBetween(before, null);
  return positionBetween(before, after);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

type TreeRow = {
  id: string; title: string; icon: string | null; kind: PageTreeNode["kind"]; access: PageTreeNode["access"];
  parentId: string | null; position: string; verifiedUntil: Date | null; hasChildren: boolean;
};

function treeNode(row: TreeRow, today: Date): PageTreeNode {
  return {
    id: row.id, title: row.title, icon: row.icon, kind: row.kind, access: row.access, parentId: row.parentId, position: row.position,
    hasChildren: row.hasChildren,
    verified: Boolean(row.verifiedUntil && row.verifiedUntil > today),
    needsReview: Boolean(row.verifiedUntil && row.verifiedUntil <= today),
  };
}

const treeColumns = (userId: string) => Prisma.sql`
  p."id", p."title", p."icon", p."kind"::text AS "kind", p."access"::text AS "access", p."parentId", p."position", p."verifiedUntil",
  EXISTS (SELECT 1 FROM "Page" c WHERE c."parentId" = p."id" AND ${readablePageFilter(userId, {}, "c")}) AS "hasChildren"`;

export const pageService = {
  // The sidebar (FR-2): the first two levels of the workspace tree and of the
  // member's Private, plus the children of pages they expanded on this device.
  // One indexed query over (workspaceId, parentId, position).
  async tree(userId: string, input: PageTreeInput): Promise<PageTree> {
    await requireMemberRole(input.workspaceId, userId);
    const expanded = [...new Set(input.expandedIds)];
    const rows = await prisma.$queryRaw<TreeRow[]>`
      SELECT ${treeColumns(userId)}
      FROM "Page" p
      WHERE p."workspaceId" = ${input.workspaceId} AND p."databaseId" IS NULL AND ${readablePageFilter(userId, {}, "p")}
        AND (p."parentId" IS NULL
          OR p."parentId" IN (SELECT r."id" FROM "Page" r WHERE r."workspaceId" = ${input.workspaceId} AND r."parentId" IS NULL AND r."databaseId" IS NULL)
          OR p."parentId" = ANY(${expanded}::text[]))
      ORDER BY p."position" ASC, p."id" ASC`;
    const today = startOfUtcDay(new Date());
    const nodes = new Map(rows.map((row) => [row.id, treeNode(row, today)]));
    const loaded = new Set([...rows.filter((row) => row.parentId === null).map((row) => row.id), ...expanded]);
    for (const node of nodes.values()) if (loaded.has(node.id)) node.children = [];
    const tree: PageTree = { workspace: [], private: [] };
    for (const row of rows) {
      const node = nodes.get(row.id)!;
      if (row.parentId === null) {
        (row.access === "PRIVATE" ? tree.private : tree.workspace).push(node);
        continue;
      }
      // A child whose parent is not on screen waits until the parent is.
      nodes.get(row.parentId)?.children?.push(node);
    }
    return tree;
  },

  // A page's children, for levels the tree loads lazily (FR-2).
  async children(userId: string, input: PageInput): Promise<PageTreeNode[]> {
    await requirePage(prisma, userId, input.pageId, "read");
    const rows = await prisma.$queryRaw<TreeRow[]>`
      SELECT ${treeColumns(userId)}
      FROM "Page" p
      WHERE p."parentId" = ${input.pageId} AND p."databaseId" IS NULL AND ${readablePageFilter(userId, {}, "p")}
      ORDER BY p."position" ASC, p."id" ASC`;
    const today = startOfUtcDay(new Date());
    return rows.map((row) => treeNode(row, today));
  },

  // The pages browser (FR-10): pages the member can read, filtered, sorted,
  // 50 at a time. Templates and Trash are their own filters.
  async list(userId: string, input: PageListInput): Promise<PageListResult> {
    await requireMemberRole(input.workspaceId, userId);
    const today = startOfUtcDay(new Date());
    const filters: Prisma.PageWhereInput[] = [{ workspaceId: input.workspaceId }];
    if (input.filter === "templates") filters.push({ isTemplate: true });
    if (input.filter === "trash") {
      // The pages someone trashed, not each page that went with them.
      filters.push({ archivedAt: { not: null }, OR: [{ parentId: null }, { parent: { archivedAt: null } }] });
    }
    if (input.filter === "mine") filters.push({ createdById: userId });
    if (input.filter === "recent") filters.push({ lastEditedAt: { not: null } });
    if (input.filter === "verified") filters.push({ verifiedUntil: { gt: today } });
    if (input.filter === "needsReview") filters.push({ OR: [{ verifiedUntil: { lte: today } }, { ownerId: null, access: { not: "PRIVATE" }, databaseId: null }] });
    if (input.query) filters.push({ title: { contains: input.query, mode: "insensitive" } });
    const readable = readablePageWhere(userId, { templates: input.filter === "templates", trashed: input.filter === "trash" });
    const sort = input.filter === "recent" ? "lastEdited" : input.sort;
    const orderBy: Prisma.PageOrderByWithRelationInput[] = sort === "title"
      ? [{ title: "asc" }, { id: "asc" }]
      : sort === "created"
        ? [{ createdAt: "desc" }, { id: "desc" }]
        : input.filter === "trash"
          ? [{ archivedAt: "desc" }, { id: "desc" }]
          : [{ lastEditedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }];
    const offset = decodeOffset(input.cursor);
    const take = Math.min(input.take, BROWSER_PAGE);
    const rows = await prisma.page.findMany({
      where: { AND: [readable, ...filters] },
      orderBy,
      skip: offset,
      take: take + 1,
      select: {
        id: true, workspaceId: true, kind: true, title: true, icon: true, access: true, parentId: true, databaseId: true,
        lastEditedAt: true, lastEditedLabel: true, createdAt: true, isTemplate: true, archivedAt: true, archivedById: true,
        verifiedAt: true, verifiedByLabel: true, verifiedUntil: true, editorsSinceVerified: true,
        parent: { select: { title: true } },
        database: { select: { title: true } },
        owner: { select: { id: true, name: true, username: true, preference: { select: { timeZone: true } } } },
      },
    });
    const page = rows.slice(0, take);
    const trashers = [...new Set(page.map((row) => row.archivedById).filter((id): id is string => Boolean(id)))];
    const labels = new Map((trashers.length ? await prisma.user.findMany({ where: { id: { in: trashers } }, select: { id: true, name: true, username: true } }) : [])
      .map((user) => [user.id, activityActorLabel(user)] as const));
    const now = new Date();
    const items: PageListItem[] = page.map((row) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      kind: row.kind,
      title: row.title,
      icon: row.icon,
      access: row.access,
      location: row.database ? row.database.title : row.parent ? row.parent.title : row.access === "PRIVATE" ? "Private" : null,
      parentId: row.parentId,
      databaseId: row.databaseId,
      owner: row.owner ? { id: row.owner.id, label: activityActorLabel(row.owner) } : null,
      lastEditedAt: row.lastEditedAt,
      lastEditedLabel: row.lastEditedLabel,
      createdAt: row.createdAt,
      isTemplate: row.isTemplate,
      archivedAt: row.archivedAt,
      archivedByLabel: row.archivedById ? labels.get(row.archivedById) ?? "a former member" : null,
      verification: pageVerification(row, row.owner?.preference?.timeZone, now),
    }));
    const next = offset + take;
    return { items, nextCursor: rows.length > take && next <= MAX_OFFSET ? encodeOffset(next) : null };
  },

  // A page's meta, location, the viewer's permissions and counts (F1).
  async get(userId: string, input: PageInput): Promise<PageMeta> {
    const access = await requirePage(prisma, userId, input.pageId, "read", { guests: true });
    const governingId = access.databaseId ?? access.id;
    const [row, governing, crumbs] = await Promise.all([
      prisma.page.findUniqueOrThrow({
        where: { id: access.id },
        select: {
          createdById: true, createdByLabel: true, fromTemplate: true, createdAt: true, lastEditedAt: true, lastEditedLabel: true,
          wordCount: true, verifiedAt: true, verifiedByLabel: true, verifiedUntil: true, editorsSinceVerified: true,
        },
      }),
      prisma.page.findUniqueOrThrow({
        where: { id: governingId },
        select: {
          owner: { select: { id: true, name: true, username: true, preference: { select: { timeZone: true } } } },
          editors: { orderBy: { createdAt: "asc" }, select: { userId: true, membership: { select: { user: { select: { name: true, username: true } } } } } },
        },
      }),
      ancestorsOf(prisma, governingId),
    ]);
    // Ancestors from the top down; a row's trail ends with its database.
    const ancestors = crumbs.filter((crumb) => crumb.id !== access.id).reverse();
    // A guest sees the pages above only when those are shared with them too,
    // and no counts of what they can't open (H7 FR-20).
    const guest = access.role === "GUEST";
    const shared = guest ? await guestPageGrants(prisma, userId, { workspaceId: access.workspaceId }) : null;
    const breadcrumbs: PageBreadcrumb[] = ancestors.filter((crumb) => !shared || shared.has(crumb.id)).map((crumb) => ({ id: crumb.id, title: crumb.title, icon: crumb.icon }));
    const [children, comments, backlinks, sourced, embedded] = await Promise.all([
      prisma.page.count({ where: { parentId: access.id, ...readablePageWhere(userId) } }),
      prisma.pageCommentThread.count({ where: { pageId: access.id, resolvedAt: null } }),
      prisma.pageReference.findMany({ where: { targetPageId: access.id, page: readablePageWhere(userId) }, distinct: ["pageId"], select: { pageId: true } }),
      prisma.decision.findMany({ where: { sourcePageId: access.id, deletedAt: null }, select: { id: true } }),
      prisma.pageReference.findMany({ where: { pageId: access.id, kind: "DECISION_EMBED", targetDecisionId: { not: null } }, distinct: ["targetDecisionId"], select: { targetDecisionId: true } }),
    ]);
    const embeddedIds = embedded.map((ref) => ref.targetDecisionId!).filter((id) => !sourced.some((decision) => decision.id === id));
    const liveEmbedded = embeddedIds.length ? await prisma.decision.count({ where: { id: { in: embeddedIds }, deletedAt: null } }) : 0;
    const owner = access.access === "PRIVATE" ? null : governing.owner;
    return {
      id: access.id,
      workspaceId: access.workspaceId,
      kind: access.kind,
      title: access.title,
      icon: access.icon,
      access: access.access,
      parentId: shared && access.parentId && !shared.has(access.parentId) ? null : access.parentId,
      databaseId: access.databaseId,
      isTemplate: access.isTemplate,
      fromTemplate: guest ? null : row.fromTemplate,
      createdBy: { id: row.createdById, label: row.createdByLabel },
      owner: owner ? { id: owner.id, label: activityActorLabel(owner) } : access.access === "PRIVATE" && row.createdById ? { id: row.createdById, label: row.createdByLabel } : null,
      editors: access.access === "LOCKED" && !guest ? governing.editors.map((editor) => ({ id: editor.userId, label: activityActorLabel(editor.membership.user) })) : [],
      createdAt: row.createdAt,
      lastEditedAt: row.lastEditedAt,
      lastEditedLabel: row.lastEditedLabel,
      archivedAt: access.archivedAt,
      wordCount: row.wordCount,
      breadcrumbs,
      viewer: access.viewer,
      verification: pageVerification(row, governing.owner?.preference?.timeZone),
      counts: { children, comments, backlinks: backlinks.length, decisions: guest ? 0 : sourced.length + liveEmbedded },
    };
  },

  // ---------------------------------------------------------------------------
  // Changing
  // ---------------------------------------------------------------------------

  // FR-1: at the top level, as a child of a page the member can edit, or
  // under Private. A child takes Private or Locked from its parent. Templates
  // (row 4) pass the first document state and where it came from.
  async create(userId: string, input: CreatePageInput, options: { docState?: Uint8Array; fromTemplate?: string } = {}): Promise<{ id: string }> {
    await requireMemberRole(input.workspaceId, userId);
    // H7 FR-17: creating pages and databases is a capability.
    await requireCapability(input.workspaceId, userId, "CREATE_PAGE", "page.create");
    return prisma.$transaction(async (tx) => {
      await lockTree(tx, input.workspaceId);
      let access: PageAccess = input.private ? "PRIVATE" : "WORKSPACE";
      let parentId: string | null = null;
      if (input.parentId) {
        const parent = await requirePage(tx, userId, input.parentId, "edit", { workspaceId: input.workspaceId });
        if (parent.isTemplate || parent.kind === "DATABASE" || parent.databaseId) throw new AppError("BAD_REQUEST", NOT_IN_TEMPLATE);
        const depth = (await ancestorsOf(tx, parent.id)).length;
        if (depth + 1 > MAX_DEPTH) throw new AppError("BAD_REQUEST", ERROR_COPY.moveDepth);
        access = parent.access === "PRIVATE" ? "PRIVATE" : parent.access === "LOCKED" ? "LOCKED" : "WORKSPACE";
        parentId = parent.id;
      }
      if (await tx.page.count({ where: { workspaceId: input.workspaceId } }) >= MAX_PAGES) throw new AppError("BAD_REQUEST", PAGE_LIMIT);
      const position = await positionAtEnd(tx, input.workspaceId, parentId, access === "PRIVATE" ? userId : null);
      const label = await memberLabel(tx, userId);
      const title = input.title ?? "";
      const page = await tx.page.create({
        data: {
          workspaceId: input.workspaceId, parentId, position, title, icon: input.icon ?? null, access,
          createdById: userId, createdByLabel: label, ownerId: userId,
          ...(options.docState ? { docState: Buffer.from(options.docState) } : {}),
          ...(options.fromTemplate ? { fromTemplate: options.fromTemplate } : {}),
        },
        select: { id: true, workspaceId: true, access: true, createdById: true },
      });
      if (access === "PRIVATE") emitPage({ ...page }, "page.changed", { by: userId });
      else await recordActivity(tx, { workspaceId: input.workspaceId, actorUserId: userId, actorLabel: label, kind: "PAGE_CREATED", subjectType: "PAGE", subjectId: page.id, summary: { title, private: false } });
      return { id: page.id };
    });
  },

  // FR-4: the title (empty shows "Untitled") and the icon (one emoji or none).
  async update(userId: string, input: UpdatePageInput): Promise<{ ok: true }> {
    const page = await requirePage(prisma, userId, input.pageId, "edit");
    await prisma.page.update({
      where: { id: page.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
      },
    });
    emitPage(await audienceFor(prisma, page), "page.changed", { by: userId });
    return { ok: true };
  },

  // FR-3: a new parent the member can edit (or the top level), between two
  // siblings. Depth stays at most 10, a page never goes under itself, and
  // private pages stay among their creator's private pages.
  async move(userId: string, input: MovePageInput): Promise<{ ok: true }> {
    const audience = await prisma.$transaction(async (tx) => {
      const page = await requirePage(tx, userId, input.pageId, "edit");
      if (page.databaseId) throw new AppError("BAD_REQUEST", "Rows move inside their database.");
      if (page.isTemplate) throw new AppError("BAD_REQUEST", "Templates aren't part of the page tree.");
      await lockTree(tx, page.workspaceId);
      let parentId: string | null = null;
      if (input.parentId) {
        if (input.parentId === page.id) throw new AppError("BAD_REQUEST", ERROR_COPY.moveInside);
        const parent = await requirePage(tx, userId, input.parentId, "edit", { workspaceId: page.workspaceId });
        if (parent.isTemplate || parent.kind === "DATABASE" || parent.databaseId) throw new AppError("BAD_REQUEST", NOT_IN_TEMPLATE);
        if ((parent.access === "PRIVATE") !== (page.access === "PRIVATE")) {
          throw new AppError("BAD_REQUEST", page.access === "PRIVATE" ? "A private page stays among your private pages. Publish it to the workspace first." : "Only private pages go inside a private page.");
        }
        // Read under the lock, so a concurrent move cannot slip a cycle in.
        const ancestors = await ancestorsOf(tx, parent.id);
        if (ancestors.some((ancestor) => ancestor.id === page.id)) throw new AppError("BAD_REQUEST", ERROR_COPY.moveInside);
        const height = Math.max(...(await subtreeOf(tx, page.id)).map((row) => row.level));
        if (ancestors.length + 1 + height > MAX_DEPTH) throw new AppError("BAD_REQUEST", ERROR_COPY.moveDepth);
        parentId = parent.id;
      }
      const position = await positionAmong(tx, {
        workspaceId: page.workspaceId, parentId, privateOf: page.access === "PRIVATE" ? page.createdById : null,
        movingId: page.id, afterId: input.afterId, beforeId: input.beforeId,
      });
      await tx.page.update({ where: { id: page.id }, data: { parentId, position } });
      return audienceOf(page);
    });
    emitPage(audience, "page.changed", { by: userId });
    return { ok: true };
  },

  // FR-5: only the owner or a manager changes access; only the creator makes
  // a page Private, and only when nothing inside it was added by someone
  // else. A page made Private goes to the top of the creator's Private with
  // everything inside it; publishing brings the whole subtree back.
  async setAccess(userId: string, input: SetPageAccessInput): Promise<{ ok: true }> {
    const result = await prisma.$transaction(async (tx) => {
      const page = await requirePage(tx, userId, input.pageId, "manage");
      if (page.databaseId) throw new AppError("BAD_REQUEST", "A row follows its database's access.");
      if (page.archivedAt) throw new AppError("FORBIDDEN", ERROR_COPY.inTrash);
      if (page.access === input.access) return null;
      if (page.isTemplate && input.access === "PRIVATE") throw new AppError("BAD_REQUEST", "Templates can't be private.");
      await lockTree(tx, page.workspaceId);
      const before = audienceOf(page);
      if (input.access === "PRIVATE" || page.access === "PRIVATE") {
        if (input.access === "PRIVATE" && page.createdById !== userId) throw new AppError("FORBIDDEN", "Only the page's creator can make it private.");
        const subtree = await subtreeOf(tx, page.id);
        if (input.access === "PRIVATE" && subtree.some((row) => row.createdById !== userId)) {
          throw new AppError("BAD_REQUEST", "Someone else added pages inside this one. Move them out before making it private.");
        }
        const row = await tx.page.findUniqueOrThrow({ where: { id: page.id }, select: { parent: { select: { access: true } } } });
        // A private page never sits under a shared one, and the other way round.
        const leavesParent = row.parent ? (row.parent.access === "PRIVATE") !== (input.access === "PRIVATE") : false;
        if (leavesParent) {
          const position = await positionAtEnd(tx, page.workspaceId, null, input.access === "PRIVATE" ? userId : null);
          await tx.page.update({ where: { id: page.id }, data: { parentId: null, position } });
        }
        const ids = subtree.map((item) => item.id);
        await tx.page.updateMany({
          where: { id: { in: ids } },
          data: input.access === "PRIVATE"
            // Private pages carry no verification and belong to their creator.
            ? { access: "PRIVATE", ownerId: userId, verifiedAt: null, verifiedById: null, verifiedByLabel: null, verifiedUntil: null, verificationNotifiedFor: null, editorsSinceVerified: [] }
            : { access: input.access },
        });
      } else {
        await tx.page.update({ where: { id: page.id }, data: { access: input.access } });
      }
      return { before, after: { ...before, access: input.access } as PageAudience };
    });
    if (result) {
      // The workspace hears only that something changed, never which page
      // became private (NFR-2); the creator hears the rest.
      if (result.after.access === "PRIVATE") emitLive({ k: "page.changed", w: result.before.workspaceId, by: userId });
      else if (result.before.access === "PRIVATE") emitPage(result.before, "page.changed", { by: userId });
      emitPage(result.after, "page.changed", { by: userId });
    }
    return { ok: true };
  },

  // FR-6: the full list of page editors of a Locked page (up to 50 members).
  async setEditors(userId: string, input: SetPageEditorsInput): Promise<{ ok: true }> {
    const audience = await prisma.$transaction(async (tx) => {
      const page = await requirePage(tx, userId, input.pageId, "manage");
      if (page.databaseId) throw new AppError("BAD_REQUEST", "A row follows its database's page editors.");
      if (page.access !== "LOCKED") throw new AppError("BAD_REQUEST", "Page editors apply to Locked pages.");
      const members = await tx.workspaceMember.findMany({ where: { ...fullMemberWhere(page.workspaceId), userId: { in: input.userIds } }, select: { userId: true } });
      if (members.length !== input.userIds.length) throw new AppError("BAD_REQUEST", "Only members of this workspace can be page editors.");
      await tx.pageEditor.deleteMany({ where: { pageId: page.id, userId: { notIn: input.userIds } } });
      if (input.userIds.length) {
        await tx.pageEditor.createMany({
          data: input.userIds.map((editorId) => ({ pageId: page.id, workspaceId: page.workspaceId, userId: editorId, addedById: userId })),
          skipDuplicates: true,
        });
      }
      return audienceOf(page);
    });
    emitPage(audience, "page.changed", { by: userId });
    return { ok: true };
  },

  // FR-7: the owner or a manager hands the page to a member who can read it.
  async setOwner(userId: string, input: SetPageOwnerInput): Promise<{ ok: true }> {
    const page = await requirePage(prisma, userId, input.pageId, "manage");
    if (page.access === "PRIVATE") throw new AppError("BAD_REQUEST", "A private page belongs to its creator.");
    if (page.databaseId) throw new AppError("BAD_REQUEST", "A row's owner is its database's owner.");
    const member = await prisma.workspaceMember.findFirst({ where: fullMemberWhere(page.workspaceId, input.ownerId), select: { userId: true } });
    if (!member) throw new AppError("BAD_REQUEST", "Only members of this workspace can own a page.");
    if (page.ownerId !== input.ownerId) await prisma.page.update({ where: { id: page.id }, data: { ownerId: input.ownerId } });
    emitPage(audienceOf(page), "page.changed", { by: userId });
    return { ok: true };
  },

  // FR-8: the page and everything under it leave the tree, search, backlinks
  // and pickers. Owner, creator or manager; any editor of a Workspace page.
  async trash(userId: string, input: PageInput): Promise<{ ok: true }> {
    const audience = await prisma.$transaction(async (tx) => {
      const page = await requirePage(tx, userId, input.pageId, "read");
      if (!page.viewer.canTrash) throw new AppError("FORBIDDEN", "You can't move this page to the trash.");
      if (page.archivedAt) return null;
      await lockTree(tx, page.workspaceId);
      const subtree = (await subtreeOf(tx, page.id)).filter((row) => !row.archivedAt);
      await tx.page.updateMany({
        where: { id: { in: subtree.map((row) => row.id) }, archivedAt: null },
        data: { archivedAt: new Date(), archivedById: userId, archiveRootId: page.id },
      });
      const audience = await audienceFor(tx, page);
      if (audience.access !== "PRIVATE") {
        await recordActivity(tx, { workspaceId: page.workspaceId, actorUserId: userId, kind: "PAGE_ARCHIVED", subjectType: "PAGE", subjectId: page.id, summary: { title: page.title, private: false } });
      }
      return audience;
    });
    if (audience) emitPage(audience, "page.changed", { by: userId });
    return { ok: true };
  },

  // FR-8: what went to the trash with the page comes back with it, to its old
  // parent, or to the top level when the parent is still in the trash.
  async restore(userId: string, input: PageInput): Promise<{ ok: true }> {
    const audience = await prisma.$transaction(async (tx) => {
      const page = await requirePage(tx, userId, input.pageId, "read");
      if (!page.viewer.canTrash) throw new AppError("FORBIDDEN", "You can't restore this page.");
      await lockTree(tx, page.workspaceId);
      const row = await tx.page.findUniqueOrThrow({
        where: { id: page.id },
        select: { archivedAt: true, archiveRootId: true, parent: { select: { archivedAt: true } } },
      });
      if (!row.archivedAt) {
        if (page.archivedAt) throw new AppError("BAD_REQUEST", "Restore the database first.");
        return null;
      }
      const batch = row.archiveRootId ?? page.id;
      const ids = (await subtreeOf(tx, page.id)).filter((item) => item.archivedAt && (item.archiveRootId ?? item.id) === batch).map((item) => item.id);
      if (row.parent?.archivedAt) {
        const position = await positionAtEnd(tx, page.workspaceId, null, page.access === "PRIVATE" ? page.createdById : null);
        await tx.page.update({ where: { id: page.id }, data: { parentId: null, position } });
      }
      await tx.page.updateMany({ where: { id: { in: [page.id, ...ids] } }, data: { archivedAt: null, archivedById: null, archiveRootId: null } });
      const audience = await audienceFor(tx, page);
      if (audience.access !== "PRIVATE") {
        await recordActivity(tx, { workspaceId: page.workspaceId, actorUserId: userId, kind: "PAGE_RESTORED", subjectType: "PAGE", subjectId: page.id, summary: { title: page.title, private: false } });
      }
      return audience;
    });
    if (audience) emitPage(audience, "page.changed", { by: userId });
    return { ok: true };
  },

  // FR-9: the owner or a manager deletes a trashed page forever, with its
  // descendants, rows, updates, versions, comments and attachments (cascades;
  // files go through the DeletedFile trigger).
  async purge(userId: string, input: PageInput): Promise<{ ok: true }> {
    const page = await requirePage(prisma, userId, input.pageId, "manage");
    const row = await prisma.page.findUniqueOrThrow({ where: { id: page.id }, select: { archivedAt: true } });
    if (!row.archivedAt) throw new AppError("BAD_REQUEST", "Move the page to the trash first.");
    const audience = await audienceFor(prisma, page);
    await prisma.page.delete({ where: { id: page.id } });
    emitPage(audience, "page.changed", { by: userId });
    return { ok: true };
  },

  // Opening a page: its notifications for the viewer are read and action
  // items assigned to them are seen (FR-69).
  async markSeen(userId: string, input: PageInput): Promise<{ ok: true }> {
    const page = await requirePage(prisma, userId, input.pageId, "read", { guests: true });
    const now = new Date();
    const [tasks, notifications] = await Promise.all([
      prisma.pageTask.updateMany({ where: { pageId: page.id, assigneeId: userId, seenAt: null }, data: { seenAt: now } }),
      prisma.notification.updateMany({ where: { recipientUserId: userId, pageId: page.id, readAt: null }, data: { readAt: now } }),
    ]);
    if (tasks.count) emitLive({ k: "page.tasks", u: userId, by: userId });
    if (notifications.count) emitLive({ k: "notification.read", u: userId, by: userId });
    return { ok: true };
  },
};

function encodeOffset(offset: number) {
  return Buffer.from(String(offset)).toString("base64url");
}

function decodeOffset(cursor: string | undefined) {
  if (!cursor) return 0;
  const offset = Number(Buffer.from(cursor, "base64url").toString());
  return Number.isInteger(offset) && offset >= 0 && offset <= MAX_OFFSET ? offset : 0;
}
