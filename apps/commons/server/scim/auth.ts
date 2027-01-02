import { TRPCError } from "@trpc/server";

import { SCIM_REQUESTS_PER_MINUTE } from "../../lib/enterprise/limits";
import { ScimError } from "../../lib/scim/errors";
import { prismaTx } from "../db/prisma";
import type { RecordAuditInput } from "../enterprise/audit";
import { touchToken, verifyToken } from "../enterprise/tokens";
import { createRateLimitGuardByKey } from "../middleware/rateLimit";

// Who is calling SCIM (H7 TDD, SCIM; FRD FR-64, FR-69): a SCIM token and
// nothing else, which names the one workspace the caller can reach. Checked
// in the database on every request, so a revoked token stops the next call.
export type ScimCaller = {
  workspaceId: string;
  token: { id: string; name: string };
  requestId: string;
  client: NonNullable<RecordAuditInput["client"]>;
};

const guard = createRateLimitGuardByKey({ routeKey: "scim", limit: SCIM_REQUESTS_PER_MINUTE, windowSeconds: 60 });

export async function authenticateScim(headers: Headers, requestId: string): Promise<Pick<ScimCaller, "workspaceId" | "token">> {
  const match = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization")?.trim() ?? "");
  const verified = match ? await verifyToken(prismaTx, match[1]!, ["SCIM"]) : null;
  // One answer for every reason, so a caller learns nothing about a token's state.
  if (!verified?.ok || !verified.token.workspaceId) throw new ScimError(401, "Send a working SCIM token: Authorization: Bearer cmns_scim_…");
  const { token } = verified;
  try {
    await guard(token.id, requestId);
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") throw new ScimError(429, "Too many requests. Wait a minute, then try again.");
    throw error;
  }
  await touchToken(token.id);
  return { workspaceId: verified.token.workspaceId, token: { id: token.id, name: token.name } };
}
