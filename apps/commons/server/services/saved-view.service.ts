import type {
  CreateSavedViewInput,
  DeleteSavedViewInput,
  ListSavedViewsInput,
  MoveSavedViewInput,
  RenameSavedViewInput,
  SavedViewPage,
} from "@repo/validators/saved-view";
import { SAVED_VIEWS_MAX } from "@repo/validators/saved-view";
import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";

import { parseFilters, pagePath, serializeFilters } from "../../lib/decision-filters";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import type { Tx } from "./decision-record";
import { requireWorkspaceAction } from "./workspace.access";
import { WORKSPACE_ACTIONS, canChangeSavedView, canPerformWorkspaceAction } from "./workspace.permissions";
import { fullMemberWhere } from "../enterprise/membership";
import { notHeldSql } from "../two-step/context";

// Saved views (signature depth FRD, F13, FR-37, FR-38): a member keeps the
// pages and filters they return to, listed in the sidebar under the
// workspace's Views. Views are personal: nobody else sees them, managers
// included, so a view that is not the caller's reads as not found. They are
// not workspace activity, so they write no activity event; the views.changed
// notice for the member's other tabs comes from server/live/personal.ts.
//
// The query is the filter codec's (lib/decision-filters.ts). It is cleaned on
// save and parsed again on every read, so a view whose filters name a member
// who left, or a value that no longer exists, opens without that filter and
// reports which ones were dropped.

const NOT_FOUND_MESSAGE = "Saved view not found.";
export const SAVED_VIEWS_LIMIT_MESSAGE = `You can keep up to ${SAVED_VIEWS_MAX} views in a workspace. Delete one to save another.`;

const viewSelect = { id: true, userId: true, workspaceId: true, name: true, page: true, query: true, position: true } as const;
type ViewRow = { id: string; name: string; page: SavedViewPage; query: string };

// Membership held through commit (FOR UPDATE), so one member's saves are
// applied one at a time (the limit and positions cannot race) and a removal
// and a save have a clear order.
async function lockMember(tx: Tx, workspaceId: string, userId: string): Promise<WorkspaceRole> {
  const rows = await tx.$queryRaw<Array<{ role: WorkspaceRole }>>`
    SELECT "role" FROM "WorkspaceMember" -- membership: full
    WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId} AND "role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`"workspaceId"`)}
    FOR UPDATE
  `;
  const role = rows[0]?.role;
  if (!role || !canPerformWorkspaceAction(role, WORKSPACE_ACTIONS.READ)) throw new AppError("FORBIDDEN", "You are not a member of this workspace.");
  return role;
}

// The caller's own view, with their membership of its workspace locked.
async function ownView(tx: Tx, userId: string, viewId: string) {
  const view = await tx.savedView.findUnique({ where: { id: viewId }, select: viewSelect });
  if (!view || !canChangeSavedView(view, userId)) throw new AppError("NOT_FOUND", NOT_FOUND_MESSAGE);
  await lockMember(tx, view.workspaceId, userId);
  return view;
}

function ordered(tx: Tx, userId: string, workspaceId: string) {
  return tx.savedView.findMany({ where: { userId, workspaceId }, orderBy: [{ position: "asc" }, { id: "asc" }], select: viewSelect, take: SAVED_VIEWS_MAX + 1 });
}

// Shapes each view for the sidebar: its filters re-parsed against today's
// members, the address that opens it, and the filters left out (FR-38).
// A view with dropped filters opens with `view=<id>` so the page can say so.
export function presentViews(workspaceId: string, rows: ViewRow[], members: ReadonlySet<string>) {
  return rows.map((row) => {
    const parsed = parseFilters(row.query, row.page, { knownOwners: members });
    const query = serializeFilters(parsed.filters, row.page);
    const params = new URLSearchParams(query);
    if (parsed.dropped.length) params.set("view", row.id);
    const search = params.toString();
    return {
      id: row.id,
      name: row.name,
      page: row.page,
      query,
      href: search ? `${pagePath(workspaceId, row.page)}?${search}` : pagePath(workspaceId, row.page),
      dropped: parsed.dropped,
    };
  });
}

// The members a set of views names as owners, so a removed one is dropped.
async function knownOwners(db: Pick<Tx, "workspaceMember">, workspaceId: string, rows: ViewRow[]) {
  const ownerIds = [...new Set(rows.flatMap((row) => {
    const owner = new URLSearchParams(row.query).get("owner");
    return owner && owner !== "none" ? [owner] : [];
  }))];
  if (!ownerIds.length) return new Set<string>();
  const members = await db.workspaceMember.findMany({ where: { ...fullMemberWhere(workspaceId), userId: { in: ownerIds } }, select: { userId: true } });
  return new Set(members.map((member) => member.userId));
}

async function listIn(tx: Tx, userId: string, workspaceId: string) {
  const rows = await ordered(tx, userId, workspaceId);
  return { views: presentViews(workspaceId, rows, await knownOwners(tx, workspaceId, rows)), limit: SAVED_VIEWS_MAX };
}

export const savedViewService = {
  // The member's views in one workspace, in their chosen order.
  async list(userId: string, input: ListSavedViewsInput, requestId: string) {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, requestId);
    const rows = await prisma.savedView.findMany({
      where: { userId, workspaceId: input.workspaceId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: viewSelect,
      take: SAVED_VIEWS_MAX,
    });
    return { views: presentViews(input.workspaceId, rows, await knownOwners(prisma, input.workspaceId, rows)), limit: SAVED_VIEWS_MAX };
  },

  // Saves a page and its filters at the end of the list (FR-37). The query is
  // stored as the codec writes it, keeping only the page's known filters.
  async create(userId: string, input: CreateSavedViewInput) {
    return prisma.$transaction(async (tx) => {
      await lockMember(tx, input.workspaceId, userId);
      const rows = await ordered(tx, userId, input.workspaceId);
      if (rows.length >= SAVED_VIEWS_MAX) throw new AppError("CONFLICT", SAVED_VIEWS_LIMIT_MESSAGE);
      const query = serializeFilters(parseFilters(input.query, input.page).filters, input.page);
      const position = (rows.at(-1)?.position ?? -1) + 1;
      const view = await tx.savedView.create({ data: { userId, workspaceId: input.workspaceId, name: input.name, page: input.page, query, position }, select: { id: true } });
      return { id: view.id, ...(await listIn(tx, userId, input.workspaceId)) };
    });
  },

  async rename(userId: string, input: RenameSavedViewInput) {
    return prisma.$transaction(async (tx) => {
      const view = await ownView(tx, userId, input.viewId);
      await tx.savedView.update({ where: { id: view.id }, data: { name: input.name } });
      return listIn(tx, userId, view.workspaceId);
    });
  },

  // Swaps the view with its neighbour; at either end nothing changes. Positions
  // are renumbered in list order first, so gaps or ties left by deletes never
  // make a move skip or stick.
  async move(userId: string, input: MoveSavedViewInput) {
    return prisma.$transaction(async (tx) => {
      const view = await ownView(tx, userId, input.viewId);
      const rows = await ordered(tx, userId, view.workspaceId);
      const from = rows.findIndex((row) => row.id === view.id);
      const to = input.direction === "up" ? from - 1 : from + 1;
      if (from >= 0 && to >= 0 && to < rows.length) {
        const order = rows.map((row) => row.id);
        [order[from], order[to]] = [order[to]!, order[from]!];
        const current = new Map(rows.map((row) => [row.id, row.position]));
        for (const [position, id] of order.entries()) {
          if (current.get(id) !== position) await tx.savedView.update({ where: { id }, data: { position } });
        }
      }
      return listIn(tx, userId, view.workspaceId);
    });
  },

  async delete(userId: string, input: DeleteSavedViewInput) {
    return prisma.$transaction(async (tx) => {
      const view = await ownView(tx, userId, input.viewId);
      await tx.savedView.delete({ where: { id: view.id } });
      return listIn(tx, userId, view.workspaceId);
    });
  },
};
