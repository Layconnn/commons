import { z } from "zod";

import { API_SCOPES, restError } from "@repo/validators/enterprise";

import { API_SCOPE_DESCRIPTIONS } from "../../lib/enterprise/api-scopes";
import { API_RATE } from "../../lib/enterprise/limits";
import { ENDPOINT_LIST, REST_ERROR_STATUS, type Endpoint, type OperationId, type RestErrorCode } from "./endpoints";

// The OpenAPI 3.1 document (H7 FR-40), built from the endpoint table and the
// endpoints' own zod schemas, so it can't drift from what the API does.
// OpenAPI 3.1 schemas are JSON Schema 2020-12, which z.toJSONSchema writes.

type Json = Record<string, unknown>;

const ERROR_TEXT: Readonly<Record<RestErrorCode, string>> = {
  unauthorized: "The token is missing, malformed, unknown, expired or revoked.",
  forbidden: "The token's person may not do this here.",
  insufficient_scope: "The token lacks the scope.",
  not_found: "No such endpoint or item, or the token may not read it.",
  invalid_request: "A parameter or field is not valid; fields names each one.",
  rate_limited: "Over the limit; Retry-After says how many seconds to wait.",
  conflict: "It conflicts with the current state, or the Idempotency-Key was used for another request.",
  internal: "Something went wrong in Commons.",
};

function schemaOf(schema: z.ZodType, io: "input" | "output"): Json {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, { io }) as Json;
  void _dialect;
  return json;
}

const ref = (name: string) => ({ $ref: `#/components/${name}` });
const rateHeaders = { "X-Request-Id": ref("headers/RequestId"), "X-RateLimit-Limit": ref("headers/RateLimitLimit"), "X-RateLimit-Remaining": ref("headers/RateLimitRemaining"), "X-RateLimit-Reset": ref("headers/RateLimitReset") };

function errorResponses(codes: readonly RestErrorCode[]): Json {
  const byStatus = new Map<number, RestErrorCode[]>();
  for (const code of codes) byStatus.set(REST_ERROR_STATUS[code], [...(byStatus.get(REST_ERROR_STATUS[code]) ?? []), code]);
  return Object.fromEntries([...byStatus].map(([status, group]) => [String(status), {
    description: group.map((code) => `\`${code}\`: ${ERROR_TEXT[code]}`).join(" "),
    headers: status === 429 ? { ...rateHeaders, "Retry-After": ref("headers/RetryAfter") } : rateHeaders,
    content: { "application/json": { schema: ref("schemas/Error") } },
  }]));
}

function parametersOf(endpoint: Endpoint): Json[] {
  const parameters: Json[] = [];
  if (endpoint.path.includes("{id}")) parameters.push({ name: "id", in: "path", required: true, description: `The ${endpoint.within}'s id.`, schema: { type: "string" } });
  if (endpoint.query) {
    const { properties = {}, required = [] } = schemaOf(endpoint.query, "input") as { properties?: Record<string, Json>; required?: string[] };
    for (const [name, schema] of Object.entries(properties)) parameters.push({ name, in: "query", required: required.includes(name), schema });
  }
  if (endpoint.method === "POST") parameters.push(ref("parameters/IdempotencyKey"));
  return parameters;
}

function operationOf(operationId: OperationId, endpoint: Endpoint): Json {
  const write = endpoint.method === "POST";
  const codes: RestErrorCode[] = [
    ...(endpoint.query || endpoint.body ? ["invalid_request" as const] : []), "unauthorized", "forbidden", ...(endpoint.scope ? ["insufficient_scope" as const] : []),
    ...(endpoint.within ? ["not_found" as const] : []), ...(write ? ["conflict" as const] : []), "rate_limited", "internal",
  ];
  return {
    operationId, tags: [endpoint.tag], summary: endpoint.summary,
    description: [endpoint.description, endpoint.scope ? `Scope: \`${endpoint.scope}\`.` : "Any valid token."].filter(Boolean).join(" "),
    security: [{ token: endpoint.scope ? [endpoint.scope] : [] }],
    parameters: parametersOf(endpoint),
    ...(endpoint.body ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(endpoint.body, "input") } } } } : {}),
    responses: {
      [write ? "201" : "200"]: { description: write ? "Created." : "OK.", headers: rateHeaders, content: { "application/json": { schema: schemaOf(endpoint.response, "output") } } },
      ...errorResponses(codes),
    },
  };
}

export function openApiDocument(origin: string): Json {
  const paths: Record<string, Json> = {};
  for (const [operationId, endpoint] of ENDPOINT_LIST) (paths[endpoint.path] ??= {})[endpoint.method.toLowerCase()] = operationOf(operationId, endpoint);
  return {
    openapi: "3.1.0",
    info: {
      title: "Commons API", version: "1.0.0",
      description: `Read a workspace's decisions, discussions, pages, tasks and activity, and propose decisions, start discussions and reply. Guide: ${origin}/developers\n\nScopes:\n${API_SCOPES.map((scope) => `- \`${scope}\`: ${API_SCOPE_DESCRIPTIONS[scope]}`).join("\n")}`,
    },
    servers: [{ url: `${origin}/api/v1` }],
    tags: [...new Set(ENDPOINT_LIST.map(([, endpoint]) => endpoint.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { token: { type: "http", scheme: "bearer", bearerFormat: "cmns_pat_… or cmns_ws_…", description: "A personal or workspace token from Commons' settings." } },
      schemas: { Error: schemaOf(restError, "output") },
      parameters: {
        IdempotencyKey: { name: "Idempotency-Key", in: "header", required: false, description: "Repeating a request with the same key within 24 hours returns the first answer and creates nothing new.", schema: { type: "string", minLength: 8, maxLength: 128 } },
      },
      headers: {
        RequestId: { description: "Names this request; quote it when reporting a problem.", schema: { type: "string" } },
        RateLimitLimit: { description: `Requests allowed a minute by the budget closest to its limit: ${API_RATE.perToken} a token, ${API_RATE.writesPerToken} of them writes, and ${API_RATE.perWorkspace} a workspace.`, schema: { type: "integer" } },
        RateLimitRemaining: { description: "Requests left in that budget.", schema: { type: "integer" } },
        RateLimitReset: { description: "When it resets, in Unix seconds.", schema: { type: "integer" } },
        RetryAfter: { description: "Seconds to wait.", schema: { type: "integer" } },
      },
    },
  };
}
