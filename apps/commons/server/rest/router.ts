import type { z } from "zod";

import { prisma } from "../db/prisma";
import { runWithVia } from "../enterprise/actor-context";
import { touchToken } from "../enterprise/tokens";
import { env } from "../env";
import { withLiveChanges } from "../live/publish";
import { resolveRequestId } from "../middleware/auth";
import { captureError } from "../observability/sentry";
import { authenticateRest, requireReach, requireScope, RestBudget, type RestActor } from "./auth";
import { findEndpoint, REST_ERROR_STATUS, type Within } from "./endpoints";
import { invalidRequest, notFound, RestError, toRestError } from "./errors";
import { handlerOf } from "./handlers";
import { readIdempotencyKey, withIdempotency } from "./idempotency";
import { runAsViewer } from "../two-step/requirement";

// The REST API v1 (H7 TDD, API; FRD FR-34 to FR-39). One request: the token,
// its budget, the endpoint, its scope, the workspace's access and budget, the
// parameters, then the handler inside runWithVia ("via API", with the token's
// name) and withLiveChanges, so a write shows in open tabs as any other does.

const BASE = "/api/v1";
// Far above the largest valid body (a proposal's fields), far below Vercel's limit.
const BODY_MAX_CHARS = 128 * 1024;

const WHAT: Readonly<Record<Within, string>> = { workspace: "Workspace", decision: "Decision", discussion: "Discussion", page: "Page", task: "Task" };

// The workspace an item belongs to. Null when there is no such item; whether
// the caller may see it is checked next.
async function workspaceOf(within: Within, id: string): Promise<string | null> {
  const select = { workspaceId: true } as const;
  if (within === "workspace") return id;
  const row = within === "decision" ? await prisma.decision.findFirst({ where: { id, deletedAt: null }, select })
    : within === "discussion" ? await prisma.discussion.findUnique({ where: { id }, select })
      : within === "page" ? await prisma.page.findUnique({ where: { id }, select })
        : await prisma.task.findUnique({ where: { id }, select });
  return row?.workspaceId ?? null;
}

function parse(schema: z.ZodType | null, value: unknown, where: "query" | "body"): unknown {
  if (!schema) return null;
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalidRequest(parsed.error, where);
  return parsed.data;
}

async function readBody(request: Request): Promise<string> {
  const text = await request.text();
  if (text.length > BODY_MAX_CHARS) throw new RestError("invalid_request", "The body is too large.");
  return text;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new RestError("invalid_request", "Send a JSON body.");
  }
}

export async function handleRest(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request.headers);
  const budget = new RestBudget(requestId);
  const respond = (status: number, body: unknown, extra: Record<string, string> = {}) =>
    Response.json(body, { status, headers: { "cache-control": "no-store", "x-request-id": requestId, ...budget.headers(), ...extra } });
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "").slice(BASE.length);
  try {
    const actor = await authenticateRest(request.headers);
    // A person's token goes only where the person may (H7 FR-84). It has no
    // sign-in session, so single sign-on never exempts it.
    return actor.kind === "person" ? await runAsViewer({ id: actor.userId }, () => answer(actor)) : await answer(actor);
  } catch (error) {
    const known = toRestError(error);
    if (!known) captureError(error, { route: "rest", method: request.method, path, requestId });
    const code = known?.code ?? "internal";
    return respond(REST_ERROR_STATUS[code], {
      error: { code, message: known?.message ?? "Something went wrong. Try again.", requestId, ...(known?.fields && Object.keys(known.fields).length ? { fields: known.fields } : {}) },
    }, code === "unauthorized" ? { "www-authenticate": "Bearer" } : {});
  }

  async function answer(actor: RestActor): Promise<Response> {
    const { token } = actor;
    const [, found] = await Promise.all([budget.token(token.id, request.method !== "GET"), findEndpoint(request.method, path), touchToken(token.id)]);
    if (!found) throw new RestError("not_found", `There is no endpoint ${request.method} ${BASE}${path}.`);
    const { operation, endpoint, id } = found;
    requireScope(actor, endpoint.scope);
    let workspaceId = "";
    if (endpoint.within) {
      const item = endpoint.within === "workspace" ? null : WHAT[endpoint.within];
      const owner = await workspaceOf(endpoint.within, id);
      if (!owner) throw notFound(WHAT[endpoint.within]);
      await requireReach(actor, owner, item);
      await budget.workspace(owner);
      workspaceId = owner;
    }
    const query = parse(endpoint.query, Object.fromEntries(url.searchParams), "query");
    const origin = (env.NEXT_PUBLIC_APP_URL ?? url.origin).replace(/\/+$/, "");
    const write = endpoint.method === "POST";
    const idempotencyKey = write ? readIdempotencyKey(request.headers) : null;
    const text = write ? await readBody(request) : "";
    const body = write ? parse(endpoint.body, parseJson(text), "body") : null;

    const run = () => runWithVia({ via: "API", viaRef: token.id, viaLabel: token.name }, () => withLiveChanges(async () => ({
      status: write ? 201 : 200,
      body: await handlerOf(operation)({ actor, id, query, body, scope: { actor, workspaceId, origin }, context: { requestId, idempotencyKey } }),
    })));
    if (!idempotencyKey) {
      const result = await run();
      return respond(result.status, result.body);
    }
    const result = await withIdempotency({ tokenId: token.id, key: idempotencyKey, method: endpoint.method, path, body: text }, run);
    return respond(result.status, result.body, result.replayed ? { "idempotent-replayed": "true" } : {});
  }
}
