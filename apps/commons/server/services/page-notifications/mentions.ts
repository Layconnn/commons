import { prisma, prismaTx } from "../../db/prisma";
import { readersAmong } from "../../pages/page.access";
import type { NotificationJobData } from "../../queue/notification.queue";
import { teamMentionRecipients } from "../../teams/team-mentions";
import { activityActorLabel } from "../activity.service";
import type { PageMentionsEvent } from "./events";

// PAGE_MENTION for new mentions in a page's content (knowledge FRD, FR-17):
// one per block and member who can read the page, never the editor, never
// for private pages; dedupe page-mention:<pageId>:<blockId>:<userId>.
//
// The derive step sends only mentions it has not seen in that block before,
// and the dedupe key keeps a mention removed and written again from
// notifying twice. A page in the trash notifies nobody; a database row
// follows its database's access. Preferences (muted kinds) are applied by
// the caller, like every planner.
export async function planPageMentions(event: PageMentionsEvent): Promise<NotificationJobData[]> {
  if (!event.mentions.length && !event.teamMentions?.length) return [];
  const page = await prisma.page.findUnique({
    where: { id: event.pageId },
    select: {
      id: true, workspaceId: true, title: true, access: true, archivedAt: true,
      database: { select: { access: true, archivedAt: true } },
    },
  });
  if (!page || page.workspaceId !== event.workspaceId) return [];
  const access = page.database?.access ?? page.access;
  if (access === "PRIVATE" || page.archivedAt || page.database?.archivedAt) return [];

  // H7 slot (team mentions, FR-10): row 2 fills teamMentionRecipients's body and sends teamMentions.
  const named = new Set(event.mentions.map((mention) => mention.userId));
  const viaTeam = new Map<string, string>();
  const mentions = [...event.mentions];
  for (const { blockId, handle } of event.teamMentions ?? []) {
    const people = await teamMentionRecipients(prismaTx, {
      workspaceId: event.workspaceId, text: `@${handle}`, writerId: event.actorUserId, alreadyMentioned: [...named],
      canRead: (userIds) => readersAmong(prisma, page.id, userIds),
    });
    for (const { userId, teamHandle } of people) {
      if (named.has(userId)) continue;
      viaTeam.set(userId, teamHandle);
      mentions.push({ blockId, userId });
    }
  }

  const candidates = [...new Set(mentions.map((mention) => mention.userId))].filter((userId) => userId !== event.actorUserId);
  if (!candidates.length) return [];
  const readers = new Set(await readersAmong(prisma, page.id, candidates));
  if (!readers.size) return [];

  const actor = await prisma.user.findUnique({ where: { id: event.actorUserId }, select: { name: true, username: true } });
  const who = actor ? activityActorLabel(actor) : "Someone";
  const title = page.title.trim() || "Untitled";

  const seen = new Set<string>();
  const deliveries: NotificationJobData[] = [];
  for (const { blockId, userId } of mentions) {
    const dedupeKey = `page-mention:${page.id}:${blockId}:${userId}`;
    if (!readers.has(userId) || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    deliveries.push({
      dedupeKey,
      recipientUserId: userId,
      actorUserId: event.actorUserId,
      workspaceId: page.workspaceId,
      discussionId: null,
      commentId: null,
      pageId: page.id,
      type: "PAGE_MENTION",
      message: `${who} mentioned ${viaTeam.has(userId) ? `@${viaTeam.get(userId)}` : "you"} in ${title}.`,
      metadata: { pageId: page.id, blockId },
    });
  }
  return deliveries;
}
