import { prisma } from "../../db/prisma";
import { digestBriefsFor, type DigestBrief } from "../../intelligence/digest-brief.service";
import { captureError } from "../../observability/sentry";
import { homeService, plainExcerpt, recentDecisions, type NeedItem, type RecentDecision } from "../home.service";
import { fullMemberWhere } from "../../enterprise/membership";
import { heldPairs } from "../../two-step/requirement";

// The daily digest (daily digest PRD, FR-1 to FR-4): what needs a member, what
// was decided in the last day and what changed in their workspaces. It reuses
// Home's providers so the email and Home never disagree.

export const DIGEST_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DIGEST_NEEDS_SHOWN = 5;
// Signature depth (H2 FRD, FR-41): revisits and outcome reviews due, and the
// member's open questions, up to five each.
export const DIGEST_FOLLOW_THROUGH_SHOWN = 5;

// Kinds the digest lists in their own sections instead of under Needs you.
const FOLLOW_THROUGH_KINDS = new Set<NeedItem["kind"]>(["REVISIT", "OUTCOME_REVIEW", "QUESTION"]);

export type OpenQuestion = {
  id: string;
  workspace: { id: string; name: string };
  discussion: { id: string; title: string };
  commentId: string;
  excerpt: string | null;
  askedAt: Date;
};

export type WorkspaceActivity = {
  workspace: { id: string; name: string };
  discussions: number;
  replies: number;
  decisions: number;
};

export type Digest = {
  user: { id: string; name: string; email: string };
  generatedAt: Date;
  needs: { items: NeedItem[]; total: number };
  // "Revisits due": revisits and outcome reviews due on decisions they own.
  revisitsDue: { items: NeedItem[]; total: number };
  // "Open questions": questions they asked that are still open.
  openQuestions: { items: OpenQuestion[]; total: number };
  decided: RecentDecision[];
  activity: WorkspaceActivity[];
  // "In brief" (H6 FR-44): each included workspace's AI brief, when the
  // member's aiDigest is on. Never changes empty or the subject.
  briefs: DigestBrief[];
  // True when there is nothing to send (FR-3).
  empty: boolean;
  subject: string;
};

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function digestSubject(needs: number, decided: number, activity: WorkspaceActivity[]) {
  const parts: string[] = [];
  if (needs) parts.push(`${plural(needs, "thing")} ${needs === 1 ? "needs" : "need"} you`);
  if (decided) parts.push(plural(decided, "decision"));
  if (!parts.length) {
    const replies = activity.reduce((sum, item) => sum + item.replies, 0);
    const discussions = activity.reduce((sum, item) => sum + item.discussions, 0);
    if (discussions) parts.push(plural(discussions, "new discussion"));
    if (replies) parts.push(plural(replies, "reply", "replies"));
  }
  return `Commons: ${parts.join(", ") || "your day"}`;
}

export async function buildDigest(userId: string, options: { now?: Date; excludedWorkspaceIds?: string[] } = {}): Promise<Digest | null> {
  const now = options.now ?? new Date();
  const excluded = new Set(options.excludedWorkspaceIds ?? []);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    // membership: full
    select: { id: true, name: true, username: true, email: true, preference: { select: { aiDigest: true } }, memberships: { where: fullMemberWhere(), select: { workspace: { select: { id: true, name: true } } } } },
  });
  if (!user) return null;
  // Only workspaces the member belongs to now and has not turned off (FR-2),
  // and none that waits for their two-step sign-in (H7 FR-84).
  const waiting = await heldPairs([userId]);
  const workspaces = user.memberships.map((m) => m.workspace).filter((ws) => !excluded.has(ws.id) && !waiting.has(userId, ws.id));
  const included = new Set(workspaces.map((ws) => ws.id));
  const since = new Date(now.getTime() - DIGEST_WINDOW_MS);

  const [needs, decided, counts, questions, questionCount, briefs] = await Promise.all([
    homeService.needsYou(userId, { all: true }, now),
    recentDecisions(userId, now, DIGEST_WINDOW_MS),
    workspaces.length
      ? prisma.activityEvent.groupBy({
        by: ["workspaceId", "kind"],
        where: {
          workspaceId: { in: [...included] },
          kind: { in: ["DISCUSSION_CREATED", "COMMENT_CREATED", "DECISION_FINALIZED"] },
          createdAt: { gt: since, lte: now },
          // What others did; the member knows what they did themselves.
          NOT: { actorUserId: userId },
        },
        _count: { _all: true },
      })
      : Promise.resolve([]),
    prisma.commentQuestion.findMany({
      where: { askerId: userId, answeredAt: null, workspaceId: { in: [...included] } },
      orderBy: { createdAt: "asc" },
      take: DIGEST_FOLLOW_THROUGH_SHOWN,
      select: {
        id: true, createdAt: true, commentId: true,
        comment: { select: { body: true } },
        discussion: { select: { id: true, title: true, workspace: { select: { id: true, name: true } } } },
      },
    }),
    prisma.commentQuestion.count({ where: { askerId: userId, answeredAt: null, workspaceId: { in: [...included] } } }),
    // H6 slots (digest briefs): row 7's "In brief", on by default (aiDigest). A failure leaves it out (FR-45).
    user.preference?.aiDigest === false ? Promise.resolve([]) : digestBriefsFor(userId, [...included], now.toISOString().slice(0, 10)).catch((error: unknown) => { captureError(error, { area: "digest-brief" }); return []; }),
    // /H6 slots
  ]);

  const inWorkspaces = needs.items.filter((item) => included.has(item.workspace.id));
  const needItems = inWorkspaces.filter((item) => !FOLLOW_THROUGH_KINDS.has(item.kind));
  const dueItems = inWorkspaces.filter((item) => item.kind === "REVISIT" || item.kind === "OUTCOME_REVIEW");
  const openQuestions: OpenQuestion[] = questions.map((question) => ({
    id: question.id,
    workspace: question.discussion.workspace,
    discussion: { id: question.discussion.id, title: question.discussion.title },
    commentId: question.commentId,
    excerpt: plainExcerpt(question.comment.body, 140),
    askedAt: question.createdAt,
  }));
  const decidedItems = decided.filter((item) => included.has(item.workspace.id));
  const activity = workspaces.flatMap((workspace): WorkspaceActivity[] => {
    const of = (kind: string) => counts.find((row) => row.workspaceId === workspace.id && row.kind === kind)?._count._all ?? 0;
    const row = { workspace, discussions: of("DISCUSSION_CREATED"), replies: of("COMMENT_CREATED"), decisions: of("DECISION_FINALIZED") };
    return row.discussions + row.replies + row.decisions ? [row] : [];
  }).sort((a, b) => (b.discussions + b.replies + b.decisions) - (a.discussions + a.replies + a.decisions));

  return {
    user: { id: user.id, name: user.name?.trim() || user.username, email: user.email },
    generatedAt: now,
    needs: { items: needItems.slice(0, DIGEST_NEEDS_SHOWN), total: needItems.length },
    revisitsDue: { items: dueItems.slice(0, DIGEST_FOLLOW_THROUGH_SHOWN), total: dueItems.length },
    openQuestions: { items: openQuestions, total: questionCount },
    decided: decidedItems,
    activity,
    briefs,
    // Still skipped when there is nothing at all (FR-3; signature depth FR-41).
    empty: !needItems.length && !dueItems.length && !openQuestions.length && !decidedItems.length && !activity.length,
    // Revisits due need the member too; open questions only show.
    subject: digestSubject(needItems.length + dueItems.length, decidedItems.length, activity),
  };
}
