import { prisma } from "../db/prisma";
import { liveDriver } from "../live/drivers";
import { captureError } from "../observability/sentry";

// Losing a page while it is open (knowledge TDD, Document sync protocol,
// step 6; FR-57). Pushes are re-checked on every send, and page.changed makes
// open tabs refetch page.get and close; this also takes the page channel
// away from them at once. When a page becomes Private every other member of
// its workspace loses their live connection, so their tokens (or local
// streams) are issued again without doc:<pageId>. The awareness list is not
// trusted to say who had it open: everyone but the creator is revoked, and
// their tabs reconnect quietly and catch up.
export async function revokePageChannels(page: { workspaceId: string; createdById: string | null }): Promise<void> {
  const driver = liveDriver();
  if (!driver) return;
  try {
    // membership: guest-aware (a guest may have the page open through a grant)
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: page.workspaceId, ...(page.createdById ? { userId: { not: page.createdById } } : {}) },
      select: { userId: true },
    });
    for (const member of members) await driver.revokeUser(member.userId);
  } catch (error) {
    captureError(error, { area: "page-revoke", driver: driver.name });
  }
}
