import type { z } from "zod";

import type { ApiScope } from "@repo/validators/enterprise";

import { prisma } from "../db/prisma";
import { fullMemberWhere } from "../enterprise/membership";
import { activityActorLabel, activityService } from "../services/activity.service";
import { listAudit } from "./audit-reader";
import { reachOf, type RestActor } from "./auth";
import { ENDPOINTS, type Endpoint, type OperationId } from "./endpoints";
import { decodeCursor, encodeCursor, keyset, toPage } from "./paging";
import {
  getDecision, getDiscussion, getPage, getTask, listDecisions, listDiscussions, listMembers, listPages, listTasks, listTeams, type Scope,
} from "./workspace-reader";
import { createDiscussion, createReply, proposeDecision, type WriteContext } from "./writes";

// What each endpoint does. A handler takes its endpoint's parsed query and
// body and returns its response, so the code can't drift from the document.

type Parsed<Schema> = Schema extends z.ZodType ? z.output<Schema> : null;
type HandlerInput<Query, Body> = { actor: RestActor; id: string; query: Query; body: Body; scope: Scope; context: WriteContext };
type Handler<E> = E extends Endpoint<infer Query, infer Body, infer Response> ? (input: HandlerInput<Parsed<Query>, Parsed<Body>>) => Promise<z.input<Response>> : never;

const CURSOR_ID = /^[a-z0-9]{8,40}$/i;

const HANDLERS: { [Id in OperationId]: Handler<(typeof ENDPOINTS)[Id]> } = {
  getMe: async ({ actor }) => ({
    kind: actor.kind,
    token: { id: actor.token.id, name: actor.token.name, scopes: actor.token.scopes as ApiScope[], expiresAt: actor.token.expiresAt?.toISOString() ?? null },
    user: actor.kind === "person" ? { id: actor.userId, name: activityActorLabel(actor.user), username: actor.user.username } : null,
    workspace: actor.kind === "workspace" ? await prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { id: true, name: true } }) : null,
  }),
  listWorkspaces: async ({ actor, query }) => {
    const rows = await prisma.workspace.findMany({
      where: {
        AND: [
          actor.kind === "workspace" ? { id: actor.workspaceId } : {
            members: { some: fullMemberWhere(undefined, actor.userId) },
            ...(actor.token.allWorkspaces ? {} : { id: { in: actor.token.workspaceIds } }),
          },
          keyset(query.cursor),
        ],
      },
      select: { id: true, name: true, slug: true }, orderBy: { id: "desc" }, take: query.limit + 1,
    });
    const page = toPage(rows, query.limit, (row) => row);
    // Ones where the person lost API access, or an admin revoked the token, are left out.
    const reach = await Promise.all(page.data.map((row) => reachOf(actor, row.id)));
    return { data: page.data.flatMap((row, index) => { const found = reach[index]!; return found.ok ? [{ ...row, role: found.role }] : []; }), nextCursor: page.nextCursor };
  },
  listMembers: ({ scope, query }) => listMembers(scope, query),
  listTeams: ({ scope, query }) => listTeams(scope, query),
  listDecisions: ({ scope, query }) => listDecisions(scope, query),
  getDecision: ({ scope, id }) => getDecision(scope, id),
  proposeDecision: ({ scope, body, context }) => proposeDecision(scope, body, context),
  listDiscussions: ({ scope, query }) => listDiscussions(scope, query),
  getDiscussion: ({ scope, id, query }) => getDiscussion(scope, id, query),
  createDiscussion: ({ scope, body, context }) => createDiscussion(scope, body, context),
  createReply: ({ scope, id, body, context }) => createReply(scope, id, body, context),
  listPages: ({ scope, query }) => listPages(scope, query),
  getPage: ({ scope, id }) => getPage(scope, id),
  listTasks: ({ scope, query }) => listTasks(scope, query),
  getTask: ({ scope, id }) => getTask(scope, id),
  listActivity: async ({ scope, query }) => {
    const page = await activityService.pageFor({ workspaceId: scope.workspaceId, filter: "all", take: query.limit, ...(query.cursor ? { cursor: decodeCursor(query.cursor, CURSOR_ID) } : {}) });
    return {
      data: page.items.map((item) => ({
        id: item.id, kind: item.kind, actor: { id: item.actor.id, name: item.actor.label, via: item.via?.kind ?? "APP" as const },
        subject: { type: item.subjectType, id: item.subjectId }, summary: item.summary, createdAt: item.createdAt.toISOString(),
      })),
      nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
    };
  },
  listAudit: ({ scope, query }) => listAudit(scope.workspaceId, query),
};

// The router parsed query and body with the endpoint's own schemas.
export const handlerOf = (operation: OperationId) => HANDLERS[operation] as (input: HandlerInput<unknown, unknown>) => Promise<unknown>;
