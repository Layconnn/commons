import type { AiTerms, ChangeItem, ChangeSection, ChangeSectionKey } from "@repo/validators/intelligence";
import type { ActivityKind, Prisma } from "../../app/generated/prisma/client";

import { CHANGES_MAX, CHANNEL_EXCERPTS, EXCERPT_CHARS } from "../../lib/ai/limits";
import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { readablePageWhere } from "../pages/page.access";
import { digestEligiblePageWhere, eligiblePageWhere } from "./eligible";
import { trimTo } from "./prompt";
import { sourceHref, type Source } from "./sources";

// Change collection (H6 TDD, AI core; FRD FR-19, FR-21, FR-43). What changed
// in a workspace between two instants, grouped by section, for readable
// items only and without the viewer's own changes. Each change says whether
// it may be sent to the model (eligible): private sources on free terms are
// listed and counted, never sent. digest: true uses the "every member can
// read" rules and no viewer. Needs no AI.

type Db = Prisma.TransactionClient;

export type Change = ChangeItem & {
  // What the brief cites: the item behind the change.
  refType: Source["type"];
  refId: string;
  excerpt: string;
  updatedAt: Date;
};

export type CollectOptions = {
  viewer?: { userId: string; terms: AiTerms };
  workspaceId: string;
  from: Date;
  to: Date;
  limit?: number;
  digest?: boolean;
  // Only how many (Home cards, newSince): no excerpts.
  countOnly?: boolean;
};

export const SECTION_TITLES: Record<ChangeSectionKey, string> = {
  decisions: "Decisions",
  discussions: "Discussions",
  channels: "Channels",
  direct: "Direct messages",
  pages: "Pages",
  tasks: "Tasks",
};

const DECISION_KINDS: Partial<Record<ActivityKind, string>> = {
  DECISION_PROPOSED: "decision.proposed",
  DECISION_PROMOTED_FROM_COMMENT: "decision.proposed",
  DECISION_PROMOTED_FROM_MESSAGE: "decision.proposed",
  DECISION_PROPOSED_FROM_PAGE: "decision.proposed",
  DECISION_FINALIZED: "decision.decided",
  DECISION_SUPERSEDED: "decision.replaced",
  DECISION_DISSENT_RECORDED: "decision.dissent",
  DECISION_OUTCOME_REVIEWED: "decision.reviewed",
};

const DECISION_DETAIL: Record<string, string> = {
  "decision.proposed": "Proposed",
  "decision.decided": "Decided",
  "decision.replaced": "Replaced",
  "decision.dissent": "Dissent recorded",
  "decision.reviewed": "Outcome reviewed",
};

const PAGE_KINDS: Partial<Record<ActivityKind, string>> = { PAGE_CREATED: "page.created", DATABASE_CREATED: "page.created", PAGE_VERIFIED: "page.verified" };

const label = (user: { name: string | null; username: string } | null | undefined) => (user ? user.name?.trim() || user.username : null);
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

async function decisionChanges(db: Db, options: CollectOptions, notBy: Prisma.ActivityEventWhereInput): Promise<Change[]> {
  const events = await db.activityEvent.findMany({
    where: { workspaceId: options.workspaceId, createdAt: { gt: options.from, lte: options.to }, kind: { in: Object.keys(DECISION_KINDS) as ActivityKind[] }, subjectType: "DECISION", ...notBy },
    select: { kind: true, subjectId: true, actorLabel: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: CHANGES_MAX * 2,
  });
  if (!events.length) return [];
  const decisions = await db.decision.findMany({
    where: { id: { in: [...new Set(events.map((event) => event.subjectId))] }, deletedAt: null },
    select: { id: true, number: true, question: true, outcome: true, rationale: true, updatedAt: true },
  });
  const byId = new Map(decisions.map((row) => [row.id, row]));
  const seen = new Set<string>();
  const out: Change[] = [];
  for (const event of events) {
    const decision = byId.get(event.subjectId);
    const kind = DECISION_KINDS[event.kind];
    if (!decision || !kind || seen.has(`${decision.id}:${kind}`)) continue;
    seen.add(`${decision.id}:${kind}`);
    out.push({
      key: `decision:${decision.id}:${kind}`, section: "decisions", kind, title: decision.number ? `Decision ${decision.number}: ${decision.question}` : decision.question,
      detail: DECISION_DETAIL[kind] ?? null, href: sourceHref("decision", { workspaceId: options.workspaceId, id: decision.id }),
      at: event.createdAt.toISOString(), count: 1, mentions: 0, actor: event.actorLabel, eligible: true,
      refType: "decision", refId: decision.id, updatedAt: decision.updatedAt,
      excerpt: options.countOnly ? "" : trimTo([decision.question, decision.outcome, decision.rationale].filter(Boolean).join("\n"), EXCERPT_CHARS),
    });
  }
  return out;
}

async function discussionChanges(db: Db, options: CollectOptions, viewerId: string | null): Promise<Change[]> {
  const window = { gt: options.from, lte: options.to };
  const [created, replies] = await Promise.all([
    db.discussion.findMany({
      where: { workspaceId: options.workspaceId, createdAt: window, ...(viewerId ? { authorId: { not: viewerId } } : {}) },
      select: { id: true, title: true, body: true, createdAt: true, updatedAt: true, author: { select: { name: true, username: true } } },
      orderBy: { createdAt: "desc" },
      take: CHANGES_MAX,
    }),
    db.comment.groupBy({
      by: ["discussionId"],
      where: { workspaceId: options.workspaceId, createdAt: window, ...(viewerId ? { authorId: { not: viewerId } } : {}) },
      _count: true,
      _max: { createdAt: true },
      orderBy: { _count: { discussionId: "desc" } },
      take: CHANGES_MAX,
    }),
  ]);
  const replyCount = new Map(replies.map((row) => [row.discussionId, { count: row._count, at: row._max.createdAt }]));
  const createdIds = new Set(created.map((row) => row.id));
  const busyIds = replies.map((row) => row.discussionId).filter((id) => !createdIds.has(id));
  const busy = busyIds.length ? await db.discussion.findMany({ where: { id: { in: busyIds } }, select: { id: true, title: true, updatedAt: true } }) : [];
  const excerpts = new Map<string, string>();
  if (!options.countOnly && replies.length) {
    const latest = await db.comment.findMany({
      where: { discussionId: { in: replies.map((row) => row.discussionId) }, createdAt: window, ...(viewerId ? { authorId: { not: viewerId } } : {}) },
      select: { discussionId: true, body: true, author: { select: { name: true, username: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    for (const comment of latest) {
      const text = excerpts.get(comment.discussionId) ?? "";
      if (text.length < EXCERPT_CHARS) excerpts.set(comment.discussionId, `${text}${label(comment.author)}: ${comment.body}\n`);
    }
  }
  const out: Change[] = created.map((row) => {
    const extra = replyCount.get(row.id);
    return {
      key: `discussion:${row.id}`, section: "discussions", kind: "discussion.created", title: row.title,
      detail: extra ? `Started · ${plural(extra.count, "reply", "replies")}` : "Started", href: sourceHref("discussion", { workspaceId: options.workspaceId, id: row.id }),
      at: (extra?.at && extra.at > row.createdAt ? extra.at : row.createdAt).toISOString(), count: 1 + (extra?.count ?? 0), mentions: 0, actor: label(row.author), eligible: true,
      refType: "discussion", refId: row.id, updatedAt: row.updatedAt,
      excerpt: options.countOnly ? "" : trimTo(`${row.title}\n${row.body}\n${excerpts.get(row.id) ?? ""}`, EXCERPT_CHARS),
    };
  });
  for (const row of busy) {
    const extra = replyCount.get(row.id)!;
    out.push({
      key: `discussion:${row.id}`, section: "discussions", kind: "discussion.busy", title: row.title,
      detail: plural(extra.count, "new reply", "new replies"), href: sourceHref("discussion", { workspaceId: options.workspaceId, id: row.id }),
      at: (extra.at ?? options.to).toISOString(), count: extra.count, mentions: 0, actor: null, eligible: true,
      refType: "discussion", refId: row.id, updatedAt: row.updatedAt,
      excerpt: options.countOnly ? "" : trimTo(`${row.title}\n${excerpts.get(row.id) ?? ""}`, EXCERPT_CHARS),
    });
  }
  return out;
}

async function messageChanges(db: Db, options: CollectOptions, viewerId: string | null): Promise<Change[]> {
  const window = { gt: options.from, lte: options.to };
  // Conversations the viewer takes part in (channels they belong to, their
  // direct and group messages); for the digest, public channels only.
  const conversations = await db.conversation.findMany({
    where: {
      workspaceId: options.workspaceId,
      ...(options.digest || !viewerId ? { kind: "PUBLIC_CHANNEL" } : { members: { some: { userId: viewerId } } }),
      lastMessageAt: { gt: options.from },
    },
    select: {
      id: true, kind: true, name: true,
      // The other people, to title direct and group messages (none for the digest).
      members: { where: viewerId ? { userId: { not: viewerId } } : { userId: { in: [] } }, take: 4, select: { membership: { select: { user: { select: { name: true, username: true } } } } } },
    },
  });
  if (!conversations.length) return [];
  const ids = conversations.map((row) => row.id);
  const visible: Prisma.MessageWhereInput = { conversationId: { in: ids }, createdAt: window, deletedAt: null, kind: { not: "SYSTEM" }, ...(viewerId ? { OR: [{ authorId: null }, { authorId: { not: viewerId } }] } : {}) };
  const [counts, mentions] = await Promise.all([
    db.message.groupBy({ by: ["conversationId"], where: visible, _count: true, _max: { createdAt: true } }),
    viewerId ? db.messageMention.groupBy({ by: ["conversationId"], where: { userId: viewerId, conversationId: { in: ids }, createdAt: window }, _count: true }) : Promise.resolve([]),
  ]);
  const mentionCount = new Map(mentions.map((row) => [row.conversationId, row._count]));
  const byId = new Map(conversations.map((row) => [row.id, row]));
  const out: Change[] = [];
  for (const row of counts) {
    const conversation = byId.get(row.conversationId);
    if (!conversation || !row._count) continue;
    const channel = conversation.kind === "PUBLIC_CHANNEL" || conversation.kind === "PRIVATE_CHANNEL";
    const eligible = options.digest ? true : conversation.kind === "PUBLIC_CHANNEL" || options.viewer?.terms === "paid";
    const people = conversation.members.map((member) => label(member.membership.user)).filter(Boolean).join(", ");
    const mentioned = mentionCount.get(conversation.id) ?? 0;
    out.push({
      key: `conversation:${conversation.id}`, section: channel ? "channels" : "direct", kind: channel ? "channel.messages" : "direct.messages",
      title: channel ? `#${conversation.name ?? "channel"}` : people || "Direct message",
      detail: [plural(row._count, "new message", "new messages"), mentioned ? `${mentioned} ${mentioned === 1 ? "mentions" : "mention"} you` : null].filter(Boolean).join(" · "),
      href: `/workspace/${encodeURIComponent(options.workspaceId)}/c/${encodeURIComponent(conversation.id)}`,
      at: (row._max.createdAt ?? options.to).toISOString(), count: row._count, mentions: mentioned, actor: null, eligible,
      refType: "message", refId: conversation.id, updatedAt: row._max.createdAt ?? options.to, excerpt: "",
    });
  }
  // Excerpts (up to 20 latest messages) only for conversations that may be sent.
  if (!options.countOnly) {
    for (const change of out.filter((item) => item.eligible)) {
      const latest = await db.message.findMany({
        where: { ...visible, conversationId: change.refId },
        select: { id: true, body: true, authorLabel: true },
        orderBy: { createdAt: "desc" },
        take: CHANNEL_EXCERPTS,
      });
      // The brief cites the latest message; its link opens the conversation there.
      if (latest[0]) change.refId = latest[0].id;
      change.excerpt = trimTo(latest.reverse().map((message) => `${message.authorLabel}: ${message.body}`).join("\n"), EXCERPT_CHARS);
    }
  }
  return out;
}

async function pageChanges(db: Db, options: CollectOptions, viewerId: string | null): Promise<Change[]> {
  const window = { gt: options.from, lte: options.to };
  const readable: Prisma.PageWhereInput = options.digest || !viewerId ? digestEligiblePageWhere() : readablePageWhere(viewerId);
  const [events, edited] = await Promise.all([
    db.activityEvent.findMany({
      where: { workspaceId: options.workspaceId, createdAt: window, kind: { in: Object.keys(PAGE_KINDS) as ActivityKind[] }, subjectType: "PAGE", ...(viewerId ? { OR: [{ actorUserId: null }, { actorUserId: { not: viewerId } }] } : {}) },
      select: { kind: true, subjectId: true, actorLabel: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: CHANGES_MAX,
    }),
    db.page.findMany({
      where: { workspaceId: options.workspaceId, lastEditedAt: window, ...(viewerId ? { OR: [{ lastEditedById: null }, { lastEditedById: { not: viewerId } }] } : {}), AND: [readable] },
      select: { id: true },
      orderBy: { lastEditedAt: "desc" },
      take: CHANGES_MAX,
    }),
  ]);
  const ids = [...new Set([...events.map((event) => event.subjectId), ...edited.map((row) => row.id)])];
  if (!ids.length) return [];
  const eligibleWhere: Prisma.PageWhereInput = options.digest || !options.viewer ? digestEligiblePageWhere() : eligiblePageWhere(options.viewer.userId, options.viewer.terms);
  const [pages, eligiblePages] = await Promise.all([
    db.page.findMany({
      where: { id: { in: ids }, AND: [readable] },
      select: { id: true, title: true, plainText: options.countOnly ? false : true, lastEditedAt: true, lastEditedLabel: true, updatedAt: true },
    }),
    db.page.findMany({ where: { id: { in: ids }, AND: [eligibleWhere] }, select: { id: true } }),
  ]);
  const eligibleIds = new Set(eligiblePages.map((row) => row.id));
  const byId = new Map(pages.map((row) => [row.id, row]));
  const out = new Map<string, Change>();
  const add = (pageId: string, kind: string, at: Date, actor: string | null, detail: string) => {
    const page = byId.get(pageId);
    if (!page || out.has(pageId)) return;
    const text = "plainText" in page && typeof page.plainText === "string" ? page.plainText : "";
    out.set(pageId, {
      key: `page:${pageId}`, section: "pages", kind, title: pageTitleOrUntitled(page.title), detail,
      href: sourceHref("page", { workspaceId: options.workspaceId, id: pageId }), at: at.toISOString(), count: 1, mentions: 0, actor,
      eligible: eligibleIds.has(pageId), refType: "page", refId: pageId, updatedAt: page.lastEditedAt ?? page.updatedAt,
      excerpt: options.countOnly ? "" : trimTo(`${pageTitleOrUntitled(page.title)}\n${text}`, EXCERPT_CHARS),
    });
  };
  for (const event of events) add(event.subjectId, PAGE_KINDS[event.kind] ?? "page.changed", event.createdAt, event.actorLabel, event.kind === "PAGE_VERIFIED" ? "Verified" : "Created");
  for (const row of edited) {
    const page = byId.get(row.id);
    if (page?.lastEditedAt) add(row.id, "page.edited", page.lastEditedAt, page.lastEditedLabel ?? null, "Edited");
  }
  return [...out.values()];
}

// Decisions first, then by activity: the busiest and newest first (FR-21).
function order(changes: Change[]): Change[] {
  const rank: Record<ChangeSectionKey, number> = { decisions: 0, discussions: 1, channels: 2, direct: 3, pages: 4, tasks: 5 };
  return [...changes].sort((a, b) => rank[a.section] - rank[b.section] || b.count - a.count || b.at.localeCompare(a.at));
}

export async function collectChanges(db: Db, options: CollectOptions): Promise<{ changes: Change[]; total: number }> {
  const viewerId = options.digest ? null : options.viewer?.userId ?? null;
  const notBy: Prisma.ActivityEventWhereInput = viewerId ? { OR: [{ actorUserId: null }, { actorUserId: { not: viewerId } }] } : {};
  const groups = await Promise.all([
    decisionChanges(db, options, notBy),
    discussionChanges(db, options, viewerId),
    messageChanges(db, options, viewerId),
    pageChanges(db, options, viewerId),
    // H6 slots (changes): H5 TASK source kind, one line after H5 row 2.
    // /H6 slots
  ]);
  const all = order(groups.flat());
  return { changes: all.slice(0, options.limit ?? CHANGES_MAX), total: all.length };
}

// What Changed as sections, in the FRD's order (F3.5).
export function changeSections(changes: Change[]): ChangeSection[] {
  const sections = new Map<ChangeSectionKey, ChangeItem[]>();
  for (const change of changes) {
    const { refType: _refType, refId: _refId, excerpt: _excerpt, updatedAt: _updatedAt, ...item } = change;
    void _refType; void _refId; void _excerpt; void _updatedAt;
    sections.set(change.section, [...(sections.get(change.section) ?? []), item]);
  }
  return (Object.keys(SECTION_TITLES) as ChangeSectionKey[]).filter((key) => sections.has(key)).map((key) => ({ key, title: SECTION_TITLES[key], items: sections.get(key)! }));
}

// One eligible change as a source for the brief.
export function toSource(change: Change, workspaceId: string): Omit<Source, "id"> {
  return {
    type: change.refType, refId: change.refId, workspaceId, title: change.title, place: SECTION_TITLES[change.section],
    author: change.actor, date: new Date(change.at), text: [change.detail, change.excerpt].filter(Boolean).join("\n"),
    href: change.href, updatedAt: change.updatedAt,
  };
}
