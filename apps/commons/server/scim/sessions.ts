import { prisma } from "../db/prisma";
import { emitLive } from "../live/publish";
import { findSessionToken, invalidateSession, invalidateUserSessions } from "../middleware/auth";
import { sessionService } from "../services/session.service";

// Ending a deactivated person's sessions (H7 FRD, FR-68): every session of an
// account the workspace manages, otherwise only those its single sign-on
// started. Their open tabs hear session.changed, ask who they are and land on
// the sign-in page. Running it again is harmless.
export async function endSessionsOnDeactivation(userId: string, scope: { everySession: true } | { ssoWorkspaceId: string }): Promise<void> {
  const open = await prisma.userSession.findMany({
    where: { userId, endedAt: null, ...("ssoWorkspaceId" in scope ? { ssoWorkspaceId: scope.ssoWorkspaceId } : {}) },
    select: { id: true },
  });
  if ("everySession" in scope) await invalidateUserSessions(userId, null);
  else {
    for (const { id } of open) {
      const token = await findSessionToken(userId, id);
      if (token) await invalidateSession(token);
    }
  }
  if (!open.length) return;
  await sessionService.endSessions(userId, open.map((row) => row.id));
  emitLive({ k: "session.changed", u: userId });
}
