import { prismaTx } from "../db/prisma";
import { emitLive } from "../live/publish";
import { requiringWorkspaces } from "./locks";

// Someone turned their two-step on or off (H7 FR-87): their own tabs connect
// again with the workspaces they may open now, and the managers of each
// workspace with the rule see who still lacks it.
export async function emitTwoStepChanged(userId: string): Promise<void> {
  emitLive({ k: "twostep.changed", u: userId, by: userId });
  for (const { id } of await requiringWorkspaces(prismaTx, userId)) emitLive({ k: "twostep.changed", w: id, by: userId });
}
