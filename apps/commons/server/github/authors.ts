import type { MemberRef } from "@repo/validators/task";

import type { Prisma } from "../../app/generated/prisma/client";
import { isFullMemberOf } from "../enterprise/membership";

type Db = Prisma.TransactionClient;

// GitHub authors (work TDD, Author matching; FRD FR-54, FR-80): a link
// stores the author's GitHub user id; views resolve it at read time to the
// member who signed in with that GitHub account (H1 OAuthAccount, provider
// GITHUB) and is in the workspace. Erasure deletes the OAuthAccount, so the
// match goes with it and the link shows the GitHub login.
export async function membersForGitHubIds(db: Db, workspaceId: string, ids: readonly (bigint | number | string | null | undefined)[]): Promise<Map<string, MemberRef>> {
  const wanted = [...new Set(ids.filter((id): id is bigint | number | string => id !== null && id !== undefined).map(String))];
  const found = new Map<string, MemberRef>();
  if (!wanted.length) return found;
  const accounts = await db.oAuthAccount.findMany({
    where: { provider: "GITHUB", providerUserId: { in: wanted }, user: { memberships: isFullMemberOf(workspaceId) } },
    select: { providerUserId: true, user: { select: { id: true, name: true, username: true, avatarKey: true } } },
  });
  for (const account of accounts) {
    const { user } = account;
    found.set(account.providerUserId, { id: user.id, label: user.name?.trim() || user.username, avatarKey: user.avatarKey, member: true });
  }
  return found;
}
