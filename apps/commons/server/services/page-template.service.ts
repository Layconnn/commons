import type {
  CreatePageFromTemplateInput,
  ListTemplatesInput,
  SaveTemplateInput,
  TemplateItem,
  TemplatePreview,
  UpdateTemplateInput,
} from "@repo/validators/page-template";
import * as Y from "yjs";

import type { PageAccess, Prisma, WorkspaceRole } from "../../app/generated/prisma/client";
import { ERROR_COPY, pageTitleOrUntitled } from "../../lib/pages/labels";
import { MAX_DEPTH, MAX_PAGES, MAX_TEMPLATES } from "../../lib/pages/limits";
import { positionAfterLast } from "../../lib/pages/order";
import { isManagerRole } from "../../lib/pages/permissions";
import { docToJson, PageContentError, pageFragment, parsePageJson, withFreshBlockIds, writeJsonToFragment, type PageJson } from "../../lib/pages/schema";
import { builtInTemplate, BUILT_IN_TEMPLATE_LIST, fillContent, fillTitle, isEmptyContent, templateDate, type TemplateFiller } from "../../lib/pages/templates";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { derivePage } from "../pages/derive";
import { checkDocument, editPageDoc, loadDoc } from "../pages/doc-store";
import { requirePage } from "../pages/page.access";
import { emitPage } from "../pages/page-live";
import { activityActorLabel, recordActivity } from "./activity.service";
import { fullMemberWhere, isFullRole, type FullRole } from "../enterprise/membership";
import { requireCapability } from "../enterprise/capabilities";

// Templates (knowledge FRD, F6, FR-23 to FR-26; TDD, APIs). Six built-ins
// live in code (lib/pages/templates); workspace templates are pages marked
// isTemplate, always Workspace access, never in the tree or search. Using a
// template copies its content with new block ids and fills {{date}} and
// {{me}} for the member, in their time zone; the page remembers where it came
// from, and later edits to the template never reach it (a copy, not a link).
//
// Permissions (FRD Permissions): any member may use a template and any reader
// of a page may save it as one; the template's creator and managers rename,
// edit and delete it. Live: templates.changed (w) refreshes template lists;
// a new page arrives through page.changed (PAGE_CREATED, or the creator's
// private notice for a private page).

type Tx = Prisma.TransactionClient;

export const TEMPLATE_NOT_FOUND = "Template not found.";
const NOT_A_MEMBER = "You are not a member of this workspace.";
const ALREADY_WRITTEN = "This page already has content. Start a new page from the template instead.";
const CANT_NEST_HERE = "Pages can't be added here.";

// A template resolved for the member: what the new page starts with.
type ResolvedTemplate = { key: string; name: string; icon: string | null; title: string; content: PageJson };

async function membership(userId: string, workspaceId: string): Promise<{ role: FullRole; filler: TemplateFiller; label: string }> {
  const member = await prisma.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, userId),
    select: { role: true, user: { select: { name: true, username: true, preference: { select: { timeZone: true } } } } },
  });
  if (!member || !isFullRole(member.role)) throw new AppError("FORBIDDEN", NOT_A_MEMBER);
  const label = activityActorLabel(member.user);
  return { role: member.role, label, filler: { date: templateDate(new Date(), member.user.preference?.timeZone), me: label, userId } };
}

// A workspace template the caller can read (every member can), or NOT_FOUND.
async function workspaceTemplate(userId: string, workspaceId: string, templateId: string) {
  const page = await requirePage(prisma, userId, templateId, "read", { workspaceId }).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "NOT_FOUND") throw new AppError("NOT_FOUND", TEMPLATE_NOT_FOUND);
    throw error;
  });
  if (!page.isTemplate || page.archivedAt) throw new AppError("NOT_FOUND", TEMPLATE_NOT_FOUND);
  return page;
}

async function resolveTemplate(userId: string, workspaceId: string, key: string): Promise<ResolvedTemplate> {
  const builtIn = builtInTemplate(key);
  if (builtIn) return { key: builtIn.key, name: builtIn.name, icon: builtIn.icon, title: builtIn.title, content: builtIn.content() };
  const template = await workspaceTemplate(userId, workspaceId, key);
  const { doc } = await loadDoc(prisma, template.id);
  const content = docToJson(doc);
  doc.destroy();
  return { key: template.id, name: pageTitleOrUntitled(template.title), icon: template.icon, title: template.title, content };
}

// A Yjs state for new content, checked like any change (schema, links,
// images, limits) before it is stored.
function stateFor(content: PageJson): Uint8Array<ArrayBuffer> {
  try {
    parsePageJson(content);
  } catch (error) {
    if (error instanceof PageContentError) throw new AppError("BAD_REQUEST", "This template doesn't fit a page.");
    throw error;
  }
  const doc = new Y.Doc();
  try {
    writeJsonToFragment(pageFragment(doc), content);
    checkDocument(doc);
    return Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>;
  } finally {
    doc.destroy();
  }
}

// Text, references and tasks for a page that starts with content: derived at
// once, so search, chips and action items see it without waiting for an edit.
async function deriveNow(pageId: string) {
  try {
    await derivePage(pageId, { force: true });
  } catch (error) {
    // The sweep catches up; the page itself is saved.
    captureError(error, { area: "page-template-derive", pageId });
  }
}

async function depthOf(tx: Tx, pageId: string): Promise<number> {
  let depth = 0;
  let current: string | null = pageId;
  while (current && depth <= MAX_DEPTH) {
    depth += 1;
    const row: { parentId: string | null } | null = await tx.page.findUnique({ where: { id: current }, select: { parentId: true } });
    current = row?.parentId ?? null;
  }
  return depth;
}

function templatesChanged(workspaceId: string, by: string, templateId?: string) {
  emitLive({ k: "templates.changed", w: workspaceId, by, ...(templateId ? { g: templateId } : {}) });
}

export const pageTemplateService = {
  // FR-23, FR-25: built-ins first (in their fixed order), then the
  // workspace's templates by name.
  async list(userId: string, input: ListTemplatesInput): Promise<TemplateItem[]> {
    const { role } = await membership(userId, input.workspaceId);
    const rows = await prisma.page.findMany({
      where: { workspaceId: input.workspaceId, isTemplate: true, archivedAt: null },
      orderBy: [{ title: "asc" }, { createdAt: "asc" }],
      take: MAX_TEMPLATES,
      select: { id: true, title: true, icon: true, templateDescription: true, createdById: true, createdByLabel: true, updatedAt: true },
    });
    const manager = isManagerRole(role);
    return [
      ...BUILT_IN_TEMPLATE_LIST.map((template): TemplateItem => ({
        key: template.key, builtIn: true, name: template.name, description: template.description, icon: template.icon,
        createdBy: null, updatedAt: null, can: { edit: false, delete: false },
      })),
      ...rows.map((row): TemplateItem => {
        const steward = manager || (row.createdById !== null && row.createdById === userId);
        return {
          key: row.id, builtIn: false, name: pageTitleOrUntitled(row.title), description: row.templateDescription, icon: row.icon,
          createdBy: { id: row.createdById, label: row.createdByLabel }, updatedAt: row.updatedAt, can: { edit: steward, delete: steward },
        };
      }),
    ];
  },

  // FR-23: what a page made from it would hold, filled for the viewer.
  async preview(userId: string, input: { workspaceId: string; key: string }): Promise<TemplatePreview> {
    const { filler } = await membership(userId, input.workspaceId);
    const template = await resolveTemplate(userId, input.workspaceId, input.key);
    return { key: template.key, name: template.name, icon: template.icon, content: fillContent(template.content, filler) };
  },

  // FR-25: a copy of the page's current content as a workspace template.
  async saveFromPage(userId: string, input: SaveTemplateInput): Promise<{ id: string }> {
    const source = await requirePage(prisma, userId, input.pageId, "read");
    if (source.kind === "DATABASE") throw new AppError("BAD_REQUEST", "Databases can't be saved as templates yet.");
    if (source.archivedAt) throw new AppError("BAD_REQUEST", "Restore this page from the trash before saving it as a template.");
    const { label } = await membership(userId, source.workspaceId);
    const { doc } = await loadDoc(prisma, source.id);
    const content = withFreshBlockIds(docToJson(doc));
    doc.destroy();
    const docState = stateFor(content);
    const created = await prisma.$transaction(async (tx) => {
      // Counted under the workspace row's lock, so two saves can't pass 100 together.
      await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${source.workspaceId} FOR UPDATE`;
      const templates = await tx.page.findMany({ where: { workspaceId: source.workspaceId, isTemplate: true, archivedAt: null }, select: { position: true } });
      if (templates.length >= MAX_TEMPLATES) throw new AppError("CONFLICT", ERROR_COPY.templateLimit);
      return tx.page.create({
        data: {
          workspaceId: source.workspaceId,
          kind: "DOC",
          position: positionAfterLast(templates.map((row) => row.position)),
          title: input.name,
          icon: source.icon,
          access: "WORKSPACE",
          isTemplate: true,
          templateDescription: input.description?.trim() || null,
          createdById: userId,
          createdByLabel: label,
          ownerId: userId,
          docState,
        },
        select: { id: true },
      });
    });
    // Not derived: a template is not searched, and its mentions and to-dos
    // must not notify anyone or count as action items until a page uses it.
    templatesChanged(source.workspaceId, userId, created.id);
    return created;
  },

  // FR-25: rename or redescribe (content is edited by opening it as a page).
  async update(userId: string, input: UpdateTemplateInput): Promise<{ ok: true }> {
    const template = await requirePage(prisma, userId, input.templateId, "manage").catch((error: unknown) => {
      if (error instanceof AppError && error.code === "FORBIDDEN") throw new AppError("FORBIDDEN", "Only the template's creator or a workspace manager can change it.");
      throw error;
    });
    if (!template.isTemplate) throw new AppError("NOT_FOUND", TEMPLATE_NOT_FOUND);
    await prisma.page.update({
      where: { id: template.id },
      data: {
        ...(input.name !== undefined ? { title: input.name } : {}),
        ...(input.description !== undefined ? { templateDescription: input.description?.trim() || null } : {}),
      },
    });
    templatesChanged(template.workspaceId, userId, template.id);
    // An open copy of the template page shows the new name.
    emitPage(template, "page.changed");
    return { ok: true };
  },

  // FR-25: gone for good; pages made from it keep their content (and the id
  // in fromTemplate, which then names nothing).
  async delete(userId: string, input: { templateId: string }): Promise<{ ok: true }> {
    const template = await requirePage(prisma, userId, input.templateId, "manage").catch((error: unknown) => {
      if (error instanceof AppError && error.code === "FORBIDDEN") throw new AppError("FORBIDDEN", "Only the template's creator or a workspace manager can delete it.");
      throw error;
    });
    if (!template.isTemplate) throw new AppError("NOT_FOUND", TEMPLATE_NOT_FOUND);
    // A template never has child pages (none can be added under one); the
    // condition keeps a delete from ever reaching a real page.
    await prisma.page.deleteMany({ where: { id: template.id, isTemplate: true } });
    templatesChanged(template.workspaceId, userId, template.id);
    emitPage(template, "page.changed");
    return { ok: true };
  },

  // FR-24: a new page from a template, or (pageId) an empty page filled with one (FR-26).
  async createPage(userId: string, input: CreatePageFromTemplateInput): Promise<{ id: string }> {
    const { filler, label } = await membership(userId, input.workspaceId);
    const template = await resolveTemplate(userId, input.workspaceId, input.key);
    const content = withFreshBlockIds(fillContent(template.content, filler));
    const title = fillTitle(template.title, filler);
    if (input.pageId) return fillEmptyPage(userId, input.workspaceId, input.pageId, { ...template, title, content });
    // H7 FR-17: a new page from a template is a new page.
    await requireCapability(input.workspaceId, userId, "CREATE_PAGE", "pageTemplate.createPage");

    // Where it goes (FR-1): a child takes Locked or Private from its parent;
    // a page under Private is private.
    let access: PageAccess = input.private ? "PRIVATE" : "WORKSPACE";
    const parentId = input.parentId ?? null;
    if (parentId) {
      const parent = await requirePage(prisma, userId, parentId, "edit", { workspaceId: input.workspaceId });
      if (parent.isTemplate || parent.kind === "DATABASE" || parent.databaseId) throw new AppError("BAD_REQUEST", CANT_NEST_HERE);
      if (input.private && parent.access !== "PRIVATE") throw new AppError("BAD_REQUEST", "A private page can only go under Private or another private page.");
      access = parent.access === "WORKSPACE" ? "WORKSPACE" : parent.access;
    }
    const docState = stateFor(content);

    const page = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${input.workspaceId} FOR UPDATE`;
      if (parentId && await depthOf(tx, parentId) >= MAX_DEPTH) throw new AppError("BAD_REQUEST", ERROR_COPY.moveDepth);
      const count = await tx.page.count({ where: { workspaceId: input.workspaceId } });
      if (count >= MAX_PAGES) throw new AppError("CONFLICT", "This workspace has 5,000 pages, the most it can hold.");
      const last = await tx.page.findFirst({
        where: { workspaceId: input.workspaceId, parentId, databaseId: null, isTemplate: false },
        orderBy: { position: "desc" },
        select: { position: true },
      });
      const created = await tx.page.create({
        data: {
          workspaceId: input.workspaceId,
          kind: "DOC",
          parentId,
          position: positionAfterLast(last ? [last.position] : []),
          title,
          icon: template.icon,
          access,
          createdById: userId,
          createdByLabel: label,
          ownerId: userId,
          fromTemplate: template.key,
          docState,
        },
        select: { id: true, workspaceId: true, access: true, createdById: true },
      });
      // Events exist only for pages outside Private (FR-70).
      if (access !== "PRIVATE") {
        await recordActivity(tx, {
          workspaceId: input.workspaceId, actorUserId: userId, actorLabel: label, kind: "PAGE_CREATED", subjectType: "PAGE", subjectId: created.id,
          summary: { title: pageTitleOrUntitled(title), template: template.name },
        });
      }
      return created;
    });
    // The creator's own tabs (tree, Private) hear about a private page; nobody else does (NFR-2).
    if (access === "PRIVATE") emitPage(page, "page.changed");
    await deriveNow(page.id);
    return { id: page.id };
  },
};

// FR-26: the chips on an empty page fill that page. Refused once it has a
// title or content (checked under the page's row lock, so a member typing at
// the same moment never loses their words).
async function fillEmptyPage(userId: string, workspaceId: string, pageId: string, template: ResolvedTemplate): Promise<{ id: string }> {
  const page = await requirePage(prisma, userId, pageId, "edit", { workspaceId });
  if (page.isTemplate || page.kind === "DATABASE") throw new AppError("BAD_REQUEST", "A template can't be applied to this page.");
  if (page.title.trim()) throw new AppError("CONFLICT", ALREADY_WRITTEN);
  await editPageDoc(page.id, { userId }, (fragment) => {
    if (!isEmptyContent(docToJson(fragment.doc!))) throw new AppError("CONFLICT", ALREADY_WRITTEN);
    writeJsonToFragment(fragment, template.content);
  });
  const updated = await prisma.page.updateMany({
    where: { id: page.id, title: "" },
    data: { title: template.title, icon: page.icon ?? template.icon, fromTemplate: template.key },
  });
  if (updated.count) emitPage(page, "page.changed");
  await deriveNow(page.id);
  return { id: page.id };
}
