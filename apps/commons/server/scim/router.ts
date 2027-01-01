import { listResponse, serviceProviderConfig, USER_SCHEMA, userResourceType, userSchema } from "../../lib/scim/documents";
import { ScimError, scimErrorBody } from "../../lib/scim/errors";
import { parseFilter } from "../../lib/scim/filter";
import { applyPatch } from "../../lib/scim/patch";
import { pickAttributes, readUser, userResource } from "../../lib/scim/user";
import { SCIM_PAGE_SIZE } from "../../lib/enterprise/limits";
import { resolveClientIp } from "../api/trpc";
import { prismaTx } from "../db/prisma";
import { runWithVia } from "../enterprise/actor-context";
import { withLiveChanges } from "../live/publish";
import { resolveRequestId } from "../middleware/auth";
import { captureError } from "../observability/sentry";
import { clientOf } from "../services/session.service";
import { authenticateScim, type ScimCaller } from "./auth";
import { scimBaseUrl } from "./base-url";
import { createUser, deleteUser, updateUser } from "./provision";
import { listPeople, requirePerson } from "./users";

// SCIM 2.0 for Users (H7 TDD, SCIM; FRD FR-65 to FR-69; RFC 7644). One
// request: the token, its budget, the route, then the work inside runWithVia
// ("via SCIM", with the token) and withLiveChanges, so a change an identity
// provider makes shows in open tabs as any other does.

const BASE = "/api/scim/v2";
const MEDIA_TYPE = "application/scim+json";
// Far above any real User or PatchOp.
const BODY_MAX_BYTES = 128 * 1024;

type Answer = { status: number; body?: unknown; location?: string };

async function readBody(request: Request): Promise<unknown> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== MEDIA_TYPE && type !== "application/json") throw new ScimError(415, `Send the body as ${MEDIA_TYPE}.`);
  if (Number(request.headers.get("content-length") ?? 0) > BODY_MAX_BYTES) throw new ScimError(413, "The body is too large.");
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > BODY_MAX_BYTES) throw new ScimError(413, "The body is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new ScimError(400, "The body is not valid JSON.", "invalidSyntax");
  }
}

// startIndex below 1 reads as 1 and count below 0 as 0 (RFC 7644, section 3.4.2.4).
function whole(params: URLSearchParams, name: string, fallback: number, lowest: number): number {
  const raw = params.get(name);
  if (raw === null || raw === "") return fallback;
  if (!/^[+-]?\d{1,9}$/.test(raw)) throw new ScimError(400, `${name} must be a whole number.`, "invalidValue");
  return Math.max(lowest, Number(raw));
}

const notAllowed = (allow: string) => new ScimError(405, `This address accepts ${allow}.`);

async function usersRoute(request: Request, caller: ScimCaller, id: string | undefined, params: URLSearchParams, baseUrl: string): Promise<Answer> {
  const resource = (person: Parameters<typeof userResource>[0]) => pickAttributes(userResource(person, baseUrl), params.get("attributes"), params.get("excludedAttributes"));
  const { method } = request;
  if (id === undefined) {
    if (method === "GET") {
      const filter = params.get("filter");
      const startIndex = whole(params, "startIndex", 1, 1);
      const { people, total } = await listPeople(caller.workspaceId, {
        conditions: filter ? parseFilter(filter) : [], startIndex, count: whole(params, "count", SCIM_PAGE_SIZE, 0),
      });
      return { status: 200, body: listResponse(people.map(resource), total, startIndex) };
    }
    if (method !== "POST") throw notAllowed("GET and POST");
    const { profile, active } = readUser(await readBody(request));
    // Commons has no account that is not a member, so there is nothing to make.
    if (active === false) throw new ScimError(400, "Create the user with active true, then deactivate them.", "invalidValue");
    const person = await createUser(caller, profile);
    return { status: 201, body: resource(person), location: `${baseUrl}/Users/${person.id}` };
  }
  if (method === "GET") return { status: 200, body: resource(await requirePerson(prismaTx, caller.workspaceId, id)) };
  if (method === "PUT") {
    const { profile, active } = readUser(await readBody(request));
    return { status: 200, body: resource(await updateUser(caller, id, (current) => ({ ...profile, active: active ?? current.active }))) };
  }
  if (method === "PATCH") {
    const body = await readBody(request);
    return { status: 200, body: resource(await updateUser(caller, id, (current) => applyPatch(current, body))) };
  }
  if (method === "DELETE") {
    await deleteUser(caller, id);
    return { status: 204 };
  }
  throw notAllowed("GET, PUT, PATCH and DELETE");
}

// One document, or a list of one with no id.
function discovery(documents: Readonly<Record<string, unknown>>, id: string | undefined, what: string): Answer {
  if (id === undefined) return { status: 200, body: listResponse(Object.values(documents)) };
  if (!Object.hasOwn(documents, id)) throw new ScimError(404, `There is no such ${what}.`);
  return { status: 200, body: documents[id] };
}

async function route(request: Request, caller: ScimCaller, url: URL, path: string): Promise<Answer> {
  const [endpoint, id, ...more] = path.split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  const baseUrl = scimBaseUrl();
  if (!more.length) {
    if (endpoint === "Users") return usersRoute(request, caller, id, url.searchParams, baseUrl);
    const known = endpoint === "ServiceProviderConfig" && id === undefined || endpoint === "ResourceTypes" || endpoint === "Schemas";
    if (known && request.method !== "GET") throw notAllowed("GET");
    if (known && endpoint === "ServiceProviderConfig") return { status: 200, body: serviceProviderConfig(baseUrl) };
    if (known && endpoint === "ResourceTypes") return discovery({ User: userResourceType(baseUrl) }, id, "resource type");
    if (known) return discovery({ [USER_SCHEMA]: userSchema(baseUrl) }, id, "schema");
    if (endpoint === "Me" || endpoint === "Bulk") throw new ScimError(501, `Commons does not support /${endpoint}.`);
  }
  throw new ScimError(404, "Commons supports /Users, /ServiceProviderConfig, /ResourceTypes and /Schemas.");
}

export async function handleScim(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request.headers);
  const url = new URL(request.url);
  const path = url.pathname.slice(BASE.length);
  const respond = ({ status, body, location }: Answer, extra: Record<string, string> = {}) => new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "cache-control": "no-store", "x-request-id": requestId, ...(body === undefined ? {} : { "content-type": `${MEDIA_TYPE}; charset=utf-8` }), ...(location ? { location } : {}), ...extra },
  });
  try {
    const { workspaceId, token } = await authenticateScim(request.headers, requestId);
    const caller: ScimCaller = { workspaceId, token, requestId, client: { device: clientOf(request.headers).device, ip: resolveClientIp(request.headers) } };
    return respond(await runWithVia({ via: "SCIM", viaRef: token.id, viaLabel: token.name }, () => withLiveChanges(() => route(request, caller, url, path))));
  } catch (error) {
    // Ids only: a path or a filter can name a person.
    if (!(error instanceof ScimError)) captureError(error, { route: "scim", method: request.method, requestId });
    const known = error instanceof ScimError ? error : new ScimError(500, "Something went wrong. Try again.");
    return respond({ status: known.status, body: scimErrorBody(known) }, known.status === 401 ? { "www-authenticate": "Bearer" } : known.status === 429 ? { "retry-after": "60" } : {});
  }
}
