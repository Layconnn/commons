import { prisma } from "../db/prisma";
import { liveSessionIds } from "../middleware/auth";
import { runWithViewer } from "./context";

// Which workspaces hold a person back (H7 TDD, Required two-step; FRD FR-82
// to FR-84): those that require two-step while the person's account has none.
// Two-step on the account always lifts it. Otherwise only a session started
// through that same workspace's SSO is exempt (FR-63, FR-83).

// One person, one session. Read from the database on every request, never
// cached, so the rule and a person's two-step count from the next request on.
export async function heldWorkspacesOf(userId: string, sessionId: string | undefined): Promise<Map<string, string>> {
  const rows = await prisma.$queryRaw<{ id: string; name: string }[]>`
    SELECT w."id", w."name"
    FROM "WorkspaceMember" m -- membership: guest-aware (the rule covers guests)
    JOIN "Workspace" w ON w."id" = m."workspaceId" AND w."twoStepRequired"
    JOIN "User" u ON u."id" = m."userId" AND u."totpEnabledAt" IS NULL
    WHERE m."userId" = ${userId}
      AND NOT EXISTS (
        SELECT 1 FROM "UserSession" s
        WHERE s."id" = ${sessionId ?? ""} AND s."userId" = m."userId" AND s."endedAt" IS NULL
          AND s."signInMethod" = 'SSO' AND s."ssoWorkspaceId" = m."workspaceId"
      )
  `;
  return new Map(rows.map((row) => [row.id, row.name]));
}

// Runs a request's work as this person. A failed read fails the request: it
// never lets someone in.
export async function runAsViewer<T>(viewer: { id: string; sessionId?: string }, work: () => T | Promise<T>): Promise<T> {
  const held = await heldWorkspacesOf(viewer.id, viewer.sessionId);
  return runWithViewer({ userId: viewer.id, held }, async () => work());
}

const pair = (userId: string, workspaceId: string) => `${userId}:${workspaceId}`;

export type HeldPairs = { has: (userId: string, workspaceId: string) => boolean };

// For what reaches people outside a request: push, badges and digests. Held
// unless the account has two-step or a session of that workspace's SSO is
// still alive.
export async function heldPairs(userIds: readonly string[]): Promise<HeldPairs> {
  const wanted = [...new Set(userIds)];
  if (!wanted.length) return { has: () => false };
  const rows = await prisma.$queryRaw<{ userId: string; workspaceId: string; sessionIds: string[] }[]>`
    SELECT m."userId", m."workspaceId",
      ARRAY(
        SELECT s."id" FROM "UserSession" s
        WHERE s."userId" = m."userId" AND s."endedAt" IS NULL AND s."signInMethod" = 'SSO' AND s."ssoWorkspaceId" = m."workspaceId"
      ) AS "sessionIds"
    FROM "WorkspaceMember" m -- membership: guest-aware (the rule covers guests)
    JOIN "Workspace" w ON w."id" = m."workspaceId" AND w."twoStepRequired"
    JOIN "User" u ON u."id" = m."userId" AND u."totpEnabledAt" IS NULL
    WHERE m."userId" = ANY(${wanted})
  `;
  const held = new Set<string>();
  await Promise.all(rows.map(async (row) => {
    if (row.sessionIds.length && (await liveSessionIds(row.userId, row.sessionIds)).size) return;
    held.add(pair(row.userId, row.workspaceId));
  }));
  return { has: (userId, workspaceId) => held.has(pair(userId, workspaceId)) };
}
