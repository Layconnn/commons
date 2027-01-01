import { userChannel, workspaceChannel } from "@repo/validators/live";
import { docChannel } from "@repo/validators/page-doc";

import { MAX_DOC_CHANNELS } from "../../lib/pages/limits";
import { prisma } from "../db/prisma";
import { env } from "../env";
import { canReadPage } from "../pages/page.access";
import { signAblyTokenRequest, type AblyTokenRequest } from "./drivers";
import { accessMemberWhere } from "../enterprise/membership";

// The page channels a member may join: the pages open in their tab that they
// can read right now (knowledge TDD, Document sync protocol; NFR-11).
export async function docChannelsFor(userId: string, docs: readonly string[] = []): Promise<string[]> {
  const readable: string[] = [];
  for (const pageId of [...new Set(docs)].slice(0, MAX_DOC_CHANNELS)) {
    if (await canReadPage(prisma, userId, pageId, { guests: true })) readable.push(docChannel(pageId));
  }
  return readable;
}

// The channels a member may listen to: their own, and each workspace they
// belong to right now (live updates TDD, "Tokens and permissions"; NFR-7),
// plus the page channels of readable pages open in the tab (H4).
export async function liveChannelsFor(userId: string, docs: readonly string[] = []): Promise<string[]> {
  // Guests listen to the workspace channel too: notices carry only ids, and
  // every refetch is a checked query (H7 TDD, Security and privacy).
  // membership: guest-aware
  const memberships = await prisma.workspaceMember.findMany({ where: accessMemberWhere(userId), select: { workspaceId: true }, orderBy: { workspaceId: "asc" } });
  return [userChannel(userId), ...memberships.map((membership) => workspaceChannel(membership.workspaceId)), ...(await docChannelsFor(userId, docs))];
}

export type LiveTokenResult =
  | { driver: "ably"; tokenRequest: AblyTokenRequest; channels: string[] }
  | { driver: "local"; channels: string[] }
  | { driver: "off" };

export async function liveToken(userId: string, docs: readonly string[] = []): Promise<LiveTokenResult> {
  if (env.LIVE_DRIVER === "ably" && env.ABLY_API_KEY) {
    const channels = await liveChannelsFor(userId, docs);
    return { driver: "ably", tokenRequest: signAblyTokenRequest(userId, channels), channels };
  }
  if (env.LIVE_DRIVER === "local") return { driver: "local", channels: await liveChannelsFor(userId, docs) };
  return { driver: "off" };
}
