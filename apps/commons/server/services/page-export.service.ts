import type { JSONContent } from "@tiptap/core";

import type { Prisma } from "../../app/generated/prisma/client";
import { databaseCsv } from "../../lib/pages/csv";
import { DECISION_STATUS_LABELS } from "../../lib/pages/database/values";
import { extractReferences } from "../../lib/pages/derive";
import { ACCESS_LABELS, pageTitleOrUntitled } from "../../lib/pages/labels";
import { exportFileName, pageMarkdownFile, pageToMarkdown, type MarkdownLinks, type MarkdownTarget } from "../../lib/pages/markdown";
import { docToJson } from "../../lib/pages/schema";
import type { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { loadDoc } from "../pages/doc-store";
import { requirePage, readablePageWhere } from "../pages/page.access";
import { databaseService, readDatabaseTable } from "./database.service";
import { fullMemberWhere } from "../enterprise/membership";

// Exporting knowledge (knowledge FRD, FR-74; TDD, row 12): "Export as
// Markdown" for any reader of a page, "Export as CSV" for any reader of a
// database (GET /api/pages/[pageId]/export), and the pages, page comments,
// named versions, databases and action items in an account export.
//
// What an export names follows what its reader may see (NFR-2): a link,
// chip or embed reads as its target's title only when the reader can open
// the target (readablePageWhere for pages; membership of the page's
// workspace for decisions, discussions and files), and a page's location
// names only ancestors the reader can read.

type Json = JSONContent;

export type ExportFile = { fileName: string; contentType: string; body: string };

type TreePage = { id: string; title: string; parentId: string | null; databaseId: string | null; access: string; createdById: string | null };

const NOT_A_DATABASE = "Only a database can be exported as CSV.";
const IS_A_DATABASE = "Export a database as CSV.";
const PRIVATE_PAGE = "Private page";

// The page's content as ProseMirror JSON: the derived copy when it is up to
// date, otherwise the document itself.
async function contentOf(pageId: string): Promise<Json | null> {
  const page = await prisma.page.findUnique({ where: { id: pageId }, select: { contentJson: true, derivedSeq: true, lastSeq: true } });
  if (!page) return null;
  if (page.derivedSeq >= page.lastSeq && page.contentJson) return page.contentJson as Json;
  const loaded = await loadDoc(prisma, pageId);
  return docToJson(loaded.doc);
}

function attachmentIds(doc: Json | null): string[] {
  const ids = new Set<string>();
  const visit = (node: Json) => {
    const id = node.attrs?.attachmentId;
    if ((node.type === "image" || node.type === "fileBlock") && typeof id === "string" && id) ids.add(id);
    for (const child of node.content ?? []) visit(child);
  };
  if (doc) visit(doc);
  return [...ids];
}

const joinUrl = (origin: string, path: string) => `${origin.replace(/\/+$/, "")}${path}`;

// Names for the links, chips, embeds and files in some pages' content, for
// one reader: readable is the pages they can open (readablePageWhere), memberOf
// the pages' workspaces they belong to.
async function linksFor(readable: Prisma.PageWhereInput, docs: { workspaceId: string; doc: Json | null }[], memberOf: ReadonlySet<string>, origin: string): Promise<MarkdownLinks> {
  const pageIds = new Set<string>();
  const decisionIds = new Set<string>();
  const discussionIds = new Set<string>();
  const files = new Set<string>();
  for (const { doc } of docs) {
    if (!doc) continue;
    for (const ref of extractReferences(doc)) {
      if (ref.targetPageId) pageIds.add(ref.targetPageId);
      if (ref.targetDecisionId) decisionIds.add(ref.targetDecisionId);
      if (ref.targetDiscussionId) discussionIds.add(ref.targetDiscussionId);
    }
    for (const id of attachmentIds(doc)) files.add(id);
  }
  const workspaces = [...memberOf];
  const [pages, decisions, discussions, attachments] = await Promise.all([
    pageIds.size ? prisma.page.findMany({ where: { AND: [{ id: { in: [...pageIds] } }, readable] }, select: { id: true, title: true, workspaceId: true } }) : [],
    decisionIds.size ? prisma.decision.findMany({ where: { id: { in: [...decisionIds] }, workspaceId: { in: workspaces }, deletedAt: null }, select: { id: true, question: true, status: true, workspaceId: true } }) : [],
    discussionIds.size ? prisma.discussion.findMany({ where: { id: { in: [...discussionIds] }, workspaceId: { in: workspaces } }, select: { id: true, title: true, workspaceId: true } }) : [],
    files.size ? prisma.attachment.findMany({ where: { id: { in: [...files] }, workspaceId: { in: workspaces }, status: "ATTACHED" }, select: { id: true, fileName: true } }) : [],
  ]);
  const pageMap = new Map<string, MarkdownTarget>(pages.map((page) => [page.id, { title: pageTitleOrUntitled(page.title), href: joinUrl(origin, `/workspace/${page.workspaceId}/pages/${page.id}`) }]));
  const decisionMap = new Map(decisions.map((decision) => [decision.id, { title: decision.question, href: joinUrl(origin, `/workspace/${decision.workspaceId}/decisions/${decision.id}`), status: DECISION_STATUS_LABELS[decision.status] }]));
  const discussionMap = new Map<string, MarkdownTarget>(discussions.map((discussion) => [discussion.id, { title: discussion.title, href: joinUrl(origin, `/workspace/${discussion.workspaceId}/discussions/${discussion.id}`) }]));
  const fileMap = new Map<string, MarkdownTarget>(attachments.map((file) => [file.id, { title: file.fileName, href: joinUrl(origin, `/api/files/${file.id}`) }]));
  return {
    page: (id) => pageMap.get(id) ?? null,
    decision: (id) => decisionMap.get(id) ?? null,
    discussion: (id) => discussionMap.get(id) ?? null,
    file: (id) => fileMap.get(id) ?? null,
  };
}

// "Workspace / Parent / Grandparent": the ancestors the reader can read
// (someone else's private page reads "Private page"); a row sits under its
// database.
function locationOf(page: TreePage, tree: ReadonlyMap<string, TreePage>, workspaceName: string, userId: string | null): string {
  const names: string[] = [];
  const seen = new Set<string>([page.id]);
  let next = page.databaseId ?? page.parentId;
  while (next && !seen.has(next)) {
    seen.add(next);
    const ancestor = tree.get(next);
    if (!ancestor) break;
    names.unshift(ancestor.access === "PRIVATE" && (!userId || ancestor.createdById !== userId) ? PRIVATE_PAGE : pageTitleOrUntitled(ancestor.title));
    next = ancestor.databaseId ?? ancestor.parentId;
  }
  return [workspaceName, ...names].join(" / ");
}

async function treeOf(workspaceIds: readonly string[]): Promise<Map<string, TreePage>> {
  if (!workspaceIds.length) return new Map();
  const pages = await prisma.page.findMany({
    where: { workspaceId: { in: [...workspaceIds] } },
    select: { id: true, title: true, parentId: true, databaseId: true, access: true, createdById: true },
  });
  return new Map(pages.map((page) => [page.id, page]));
}

const memberships = async (userId: string) =>
  new Set((await prisma.workspaceMember.findMany({ where: fullMemberWhere(undefined, userId), select: { workspaceId: true } })).map((row) => row.workspaceId));

// A page's text as Markdown, without the file's front matter, for a reader the
// caller has already checked (the REST API, H7 FR-35).
export async function pageBodyMarkdown(page: { id: string; workspaceId: string }, readable: Prisma.PageWhereInput, origin: string): Promise<string> {
  const doc = await contentOf(page.id);
  return pageToMarkdown(doc, await linksFor(readable, [{ workspaceId: page.workspaceId, doc }], new Set([page.workspaceId]), origin));
}

export const pageExportService = {
  // "Export as Markdown" (FR-74): any reader of the page.
  async markdown(userId: string, pageId: string, options: { origin: string }): Promise<ExportFile> {
    const page = await requirePage(prisma, userId, pageId, "read");
    if (page.kind === "DATABASE") throw new AppError("BAD_REQUEST", IS_A_DATABASE);
    const [record, workspace, doc] = await Promise.all([
      prisma.page.findUniqueOrThrow({ where: { id: page.id }, select: { createdAt: true, lastEditedAt: true } }),
      prisma.workspace.findUniqueOrThrow({ where: { id: page.workspaceId }, select: { name: true } }),
      contentOf(page.id),
    ]);
    const [tree, links] = await Promise.all([
      treeOf([page.workspaceId]),
      linksFor(readablePageWhere(userId), [{ workspaceId: page.workspaceId, doc }], new Set([page.workspaceId]), options.origin),
    ]);
    const self = tree.get(page.id) ?? { id: page.id, title: page.title, parentId: page.parentId, databaseId: page.databaseId, access: page.access, createdById: page.createdById };
    const title = pageTitleOrUntitled(page.title);
    const body = pageMarkdownFile({
      title,
      location: locationOf(self, tree, workspace.name, userId),
      access: ACCESS_LABELS[page.access],
      created: record.createdAt,
      lastEdited: record.lastEditedAt,
    }, doc, links);
    return { fileName: exportFileName(title, "md"), contentType: "text/markdown; charset=utf-8", body };
  },

  // "Export as CSV" (FR-74): any reader of the database.
  async csv(userId: string, databaseId: string): Promise<ExportFile> {
    const page = await requirePage(prisma, userId, databaseId, "read");
    if (page.kind !== "DATABASE") throw new AppError("BAD_REQUEST", NOT_A_DATABASE);
    const { database, schema, rows } = await databaseService.table(userId, { databaseId: page.id });
    return { fileName: exportFileName(pageTitleOrUntitled(database.title), "csv"), contentType: "text/csv; charset=utf-8", body: databaseCsv(schema.properties, rows) };
  },
};

// The account export's knowledge part (FR-74): pages the person created
// (Markdown with front matter; private pages included and marked), their
// page comments, their named versions (names and dates), databases they
// created (CSV each) and action items assigned to them on pages they can
// read. Content links resolve against origin when the app URL is known.
export async function exportKnowledge(userId: string, origin = "") {
  const memberOf = await memberships(userId);
  const [pages, comments, versions, tasks] = await Promise.all([
    prisma.page.findMany({
      where: { createdById: userId },
      select: {
        id: true, workspaceId: true, kind: true, title: true, access: true, parentId: true, databaseId: true, isTemplate: true, archivedAt: true, createdAt: true, lastEditedAt: true,
        workspace: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.pageComment.findMany({
      where: { authorId: userId, deletedAt: null },
      select: { id: true, workspaceId: true, threadId: true, body: true, editedAt: true, createdAt: true, thread: { select: { pageId: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.pageVersion.findMany({ where: { createdById: userId, kind: "NAMED" }, select: { pageId: true, workspaceId: true, name: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    prisma.pageTask.findMany({
      where: { assigneeId: userId, page: readablePageWhere(userId) },
      select: { pageId: true, workspaceId: true, text: true, dueOn: true, checked: true, checkedAt: true, decisionId: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const docs = pages.filter((page) => page.kind === "DOC");
  const contents = new Map<string, Json | null>();
  for (const page of docs) contents.set(page.id, await contentOf(page.id));
  const [tree, links] = await Promise.all([
    treeOf([...new Set(pages.map((page) => page.workspaceId))]),
    linksFor(readablePageWhere(userId), docs.map((page) => ({ workspaceId: page.workspaceId, doc: contents.get(page.id) ?? null })), memberOf, origin),
  ]);

  const databases = [];
  for (const page of pages.filter((candidate) => candidate.kind === "DATABASE")) {
    // A database in a workspace they have left: its structure, not its rows.
    const csv = memberOf.has(page.workspaceId) ? (await pageExportService.csv(userId, page.id).catch(() => null))?.body ?? null : null;
    databases.push({ id: page.id, workspaceId: page.workspaceId, title: page.title, access: page.access, createdAt: page.createdAt, csv });
  }

  return {
    pages: pages.filter((page) => page.kind === "DOC").map((page) => {
      const self = tree.get(page.id) ?? { id: page.id, title: page.title, parentId: page.parentId, databaseId: page.databaseId, access: page.access, createdById: userId };
      const title = pageTitleOrUntitled(page.title);
      const location = locationOf(self, tree, page.workspace.name, userId);
      return {
        id: page.id,
        workspaceId: page.workspaceId,
        title: page.title,
        location,
        access: page.access,
        private: page.access === "PRIVATE",
        template: page.isTemplate,
        databaseId: page.databaseId,
        inTrash: Boolean(page.archivedAt),
        createdAt: page.createdAt,
        lastEditedAt: page.lastEditedAt,
        fileName: exportFileName(title, "md"),
        markdown: pageMarkdownFile({ title, location, access: ACCESS_LABELS[page.access], created: page.createdAt, lastEdited: page.lastEditedAt }, contents.get(page.id) ?? null, links),
      };
    }),
    pageComments: comments.map(({ thread, ...comment }) => ({ ...comment, pageId: thread.pageId })),
    namedVersions: versions,
    databases,
    actionItems: tasks.map((task) => ({ ...task, dueOn: task.dueOn ? task.dueOn.toISOString().slice(0, 10) : null })),
  };
}

// The pages every member can read (H7 FR-74): no private pages, no rows of a
// private database, nothing in the trash. A row answers to its database.
const openToWorkspace = (workspaceId: string): Prisma.PageWhereInput => ({
  workspaceId,
  access: { not: "PRIVATE" },
  archivedAt: null,
  OR: [{ databaseId: null }, { database: { access: { not: "PRIVATE" }, archivedAt: null } }],
});

const WORKSPACE_PAGES_AT_ONCE = 50;

export type WorkspacePageFile = { kind: "page" | "database"; path: string; body: string };

// Every page of a workspace export, in its tree: "Handbook.md" with its child
// pages in "Handbook/", a database as CSV, and a row that has its own text as
// a page in its database's folder. Written for the whole workspace, not for
// whoever asked: links to private pages read as unavailable, theirs too.
export async function* workspacePageFiles(workspaceId: string, origin: string): AsyncGenerator<WorkspacePageFile> {
  const open = openToWorkspace(workspaceId);
  const [workspace, tree, pages] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } }),
    treeOf([workspaceId]),
    prisma.page.findMany({
      where: { AND: [open, { OR: [{ databaseId: null }, { wordCount: { gt: 0 } }] }] },
      select: { id: true, kind: true, title: true, parentId: true, databaseId: true },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    }),
  ]);
  const included = new Map(pages.map((page) => [page.id, page]));
  const children = new Map<string | null, typeof pages>();
  for (const page of pages) {
    // A page under a private one sits at the top, where nothing names it.
    const above = page.databaseId ?? page.parentId;
    const parent = above && included.has(above) ? above : null;
    const siblings = children.get(parent);
    if (siblings) siblings.push(page);
    else children.set(parent, [page]);
  }
  // Names are unique in their folder whatever the letter case, as most file systems need.
  const names = new Map<string, string>();
  const visit = (parent: string | null, folder: string) => {
    const taken = new Set<string>();
    for (const page of children.get(parent) ?? []) {
      const base = exportFileName(pageTitleOrUntitled(page.title), "md").slice(0, -".md".length);
      let name = base;
      for (let copy = 2; taken.has(name.toLowerCase()); copy += 1) name = `${base} (${copy})`;
      taken.add(name.toLowerCase());
      names.set(page.id, `${folder}${name}`);
      visit(page.id, `${folder}${name}/`);
    }
  };
  visit(null, "");

  const docs = pages.filter((page) => page.kind === "DOC");
  for (let start = 0; start < docs.length; start += WORKSPACE_PAGES_AT_ONCE) {
    const ids = docs.slice(start, start + WORKSPACE_PAGES_AT_ONCE).map((page) => page.id);
    // Read again: a page made private since the list was read is left out.
    const records = await prisma.page.findMany({
      where: { AND: [open, { id: { in: ids } }] },
      select: { id: true, title: true, access: true, createdAt: true, lastEditedAt: true, contentJson: true, derivedSeq: true, lastSeq: true },
    });
    const contents = new Map<string, Json | null>();
    for (const record of records) contents.set(record.id, record.derivedSeq >= record.lastSeq && record.contentJson ? record.contentJson as Json : await contentOf(record.id));
    const links = await linksFor(open, records.map((record) => ({ workspaceId, doc: contents.get(record.id) ?? null })), new Set([workspaceId]), origin);
    for (const record of records) {
      const self = tree.get(record.id);
      const path = names.get(record.id);
      if (!self || !path) continue;
      const body = pageMarkdownFile({
        title: pageTitleOrUntitled(record.title),
        location: locationOf(self, tree, workspace.name, null),
        access: ACCESS_LABELS[record.access],
        created: record.createdAt,
        lastEdited: record.lastEditedAt,
      }, contents.get(record.id) ?? null, links);
      yield { kind: "page", path: `${path}.md`, body };
    }
  }

  for (const database of pages.filter((page) => page.kind === "DATABASE")) {
    if (!(await prisma.page.count({ where: { AND: [open, { id: database.id }] } }))) continue;
    const { schema, rows } = await readDatabaseTable({ id: database.id, workspaceId });
    yield { kind: "database", path: `${names.get(database.id)!}.csv`, body: databaseCsv(schema.properties, rows) };
  }
}
