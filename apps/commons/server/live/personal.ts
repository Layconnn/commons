import { prisma } from "../db/prisma";
import { emitLive } from "./publish";

// Personal changes by mutation name (live updates TDD, FR-13): a member's own
// settings show in their other tabs, and their name and photo wherever their
// teammates see them. Sessions and the security log emit from
// recordSecurityEvent instead.
const PROFILE_MUTATIONS = new Set(["profile.update", "profile.changeUsername", "profile.setPhoto", "profile.removePhoto"]);

export async function emitPersonalChange(path: string, userId: string) {
  // "preferences.visit" only remembers the last workspace opened: no notice.
  if ((path.startsWith("preferences.") && path !== "preferences.visit") || path.startsWith("digest.")) {
    emitLive({ k: "preferences.changed", u: userId, by: userId });
    return;
  }
  // Saved views are personal (signature depth FRD, FR-37, FR-38).
  if (path.startsWith("savedView.")) {
    emitLive({ k: "views.changed", u: userId, by: userId });
    return;
  }
  // Intelligence (H6 TDD, Live updates): marking caught up moves the window
  // on every device of the member. intelligence.touch emits from touchVisit,
  // and only when the window moved.
  if (path === "catchUp.markCaughtUp") {
    emitLive({ k: "catchup.changed", u: userId, s: "p", by: userId });
    return;
  }
  // API tokens (H7 TDD, Live updates): the owner's other tabs. A workspace
  // token's change also reaches the workspace, from apiToken's service.
  if (path.startsWith("apiToken.")) {
    emitLive({ k: "apitoken.changed", u: userId, by: userId });
    return;
  }
  if (PROFILE_MUTATIONS.has(path)) {
    emitLive({ k: "profile.changed", u: userId, by: userId });
    // membership: guest-aware (their name shows wherever they take part)
    const memberships = await prisma.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true } });
    for (const { workspaceId } of memberships) emitLive({ k: "profile.changed", w: workspaceId, by: userId });
  }
}
