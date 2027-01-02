import { AsyncLocalStorage } from "node:async_hooks";

import { Prisma } from "../../app/generated/prisma/client";

// Who is asking, and which workspaces hold them back until they turn on
// two-step sign-in (H7 TDD, Required two-step; FRD FR-82 to FR-84). Filled by
// runAsViewer (requirement.ts) for the length of a request. The membership
// helpers read it and treat a held person as a non-member, so every check
// that keeps an outsider out keeps them out too.
//
// The hold is about the person asking only: whether somebody else is a member
// (a mention, an assignee, the member list) never changes. Outside a request
// (sweeps, queues, SCIM, workspace tokens) there is no viewer and no hold.

type Viewer = { userId: string; held: ReadonlyMap<string, string> };

const storage = new AsyncLocalStorage<Viewer>();

export function runWithViewer<T>(viewer: Viewer, work: () => T): T {
  return storage.run(viewer, work);
}

const NONE: ReadonlyMap<string, string> = new Map();

// Workspace id → name, for this person; empty when they are not the one asking.
export function heldWorkspaces(userId: string): ReadonlyMap<string, string> {
  const viewer = storage.getStore();
  return viewer?.userId === userId ? viewer.held : NONE;
}

export const isHeld = (workspaceId: string, userId: string) => heldWorkspaces(userId).has(workspaceId);

// For Prisma queries on a model with workspaceId. Spread it, or put it in an
// AND beside another NOT.
export function notHeldWhere(userId: string): { NOT?: { workspaceId: { in: string[] } } } {
  const held = heldWorkspaces(userId);
  return held.size ? { NOT: { workspaceId: { in: [...held.keys()] } } } : {};
}

// The same as an SQL condition on a workspace id column.
export function notHeldSql(userId: string, workspaceColumn: Prisma.Sql): Prisma.Sql {
  const held = heldWorkspaces(userId);
  return held.size ? Prisma.sql`${workspaceColumn} NOT IN (${Prisma.join([...held.keys()])})` : Prisma.sql`TRUE`;
}

export const twoStepNeededMessage = (workspace: string) => `${workspace} requires two-step sign-in. Turn it on to open this workspace.`;

// The cause of a refusal: the tRPC error formatter copies it into the error's
// data, so the client shows the set-up page for the right workspace.
export class TwoStepNeeded extends Error {
  constructor(readonly workspaceId: string, readonly workspaceName: string) {
    super("Two-step sign-in needed");
    this.name = "TwoStepNeeded";
  }
}
