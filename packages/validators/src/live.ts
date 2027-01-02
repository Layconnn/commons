import { z } from "zod";

// Live updates (live updates TDD, "Notices"). A notice says what changed and
// where, never the content: tabs refetch through the usual checked queries.
export const LIVE_KINDS = [
  "workspace.created",
  "workspace.updated",
  "workspace.deleted",
  "membership.added",
  "membership.role",
  "membership.removed",
  "membership.owner",
  "invite.changed",
  "discussion.created",
  "discussion.updated",
  "discussion.deleted",
  "discussion.followed",
  "discussion.reacted",
  "comment.created",
  "comment.updated",
  "comment.deleted",
  "comment.pinned",
  "comment.reacted",
  "decision.proposed",
  "decision.edited",
  "decision.finalized",
  "decision.replaced",
  "decision.deleted",
  "decision.review",
  // Signature depth (H2 TDD, Live updates).
  "decision.linked",
  "question.changed",
  "views.changed",
  // Real time (H3 TDD, Live updates). "typing" is ephemeral: listeners only.
  "conversation.changed",
  "conversation.read",
  "message.created",
  "message.updated",
  "typing",
  "presence.changed",
  "poll.changed",
  "schedule.changed",
  "reminder.changed",
  "push.changed",
  // Knowledge (H4 TDD, Live updates). Document changes and cursors are not
  // notices: they travel on the page channel (page-doc.ts).
  "page.changed",
  "page.content",
  "page.comments",
  "page.versions",
  "page.tasks",
  "database.changed",
  "templates.changed",
  // Work (H5 TDD, Live updates). tasks.mine is personal (u only).
  "task.changed",
  "task.comments",
  "tasks.mine",
  "project.changed",
  "cycle.changed",
  "github.changed",
  "automation.changed",
  // Intelligence (H6 TDD, Live updates). catchup.changed and catchup.brief are personal (u only).
  "intelligence.changed",
  "intelligence.usage",
  "catchup.changed",
  "catchup.brief",
  "decision.checked",
  // Enterprise (H7 TDD, Live updates). x is the team, endpoint or import job.
  // guest.changed and apitoken.changed also go to the person (u).
  "team.changed",
  "permissions.changed",
  "guest.changed",
  "audit.appended",
  "apitoken.changed",
  "webhook.changed",
  "import.changed",
  "sso.changed",
  // The two-step rule, or the two-step of someone it concerns: on the
  // workspace, and on that person's own channel (u).
  "twostep.changed",
  "data.changed",
  // Public Premises (TDD, Live updates). premise.curator is personal (u only),
  // one for each curator. Linking and answering a notice are decision.edited.
  "decision.reopened",
  "decision.kept",
  "premise.curator",
  "notification.created",
  "notification.read",
  "saved.changed",
  "home.dismissed",
  "profile.changed",
  "preferences.changed",
  "session.changed",
] as const;

export type LiveKind = (typeof LIVE_KINDS)[number];

const id = z.string().min(1).max(64);

export const liveNoticeSchema = z.object({
  k: z.enum(LIVE_KINDS),
  // Workspace the change belongs to: published on ws:<w>.
  w: id.optional(),
  // User the change concerns: published on user:<u>.
  u: id.optional(),
  d: id.optional(),
  c: id.optional(),
  x: id.optional(),
  // Conversation and poll (H3).
  t: id.optional(),
  p: id.optional(),
  // Page (H4): the page, or the database for database.changed.
  g: id.optional(),
  // Work (H5): a task, and a project.
  i: id.optional(),
  j: id.optional(),
  // "p": private. Published only on user:<u>, never on ws:<w>, so a workspace
  // never learns a private conversation (H3 FR-66) or a private page (H4
  // FR-72) exists (NFR-2).
  s: z.literal("p").optional(),
  // The member who made the change, so their own tabs skip announcing it.
  by: id.optional(),
  // Server time in milliseconds, for measuring freshness only.
  at: z.number().int().nonnegative(),
}).strict()
  .refine((notice) => Boolean(notice.w || notice.u), { message: "A notice needs a workspace or a user." })
  .refine((notice) => notice.s !== "p" || Boolean(notice.u), { message: "A private notice needs its recipient." });

export type LiveNotice = z.infer<typeof liveNoticeSchema>;

// live.token (H4): the pages open in the tab, whose page channels it adds.
export const liveTokenInputSchema = z.object({
  docs: z.array(z.string().cuid()).max(3).default([]),
}).optional();

export const workspaceChannel = (workspaceId: string) => `ws:${workspaceId}`;
export const userChannel = (userId: string) => `user:${userId}`;

// The channels one notice is published on. A private notice goes only to its
// recipient's own channel, even though it names the workspace.
export function channelsFor(notice: Pick<LiveNotice, "w" | "u" | "s">): string[] {
  if (notice.s === "p") return notice.u ? [userChannel(notice.u)] : [];
  return [notice.w ? workspaceChannel(notice.w) : null, notice.u ? userChannel(notice.u) : null].filter((channel): channel is string => channel !== null);
}
