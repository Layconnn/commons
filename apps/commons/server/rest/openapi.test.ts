import { describe, expect, it } from "vitest";

import { restError } from "@repo/validators/enterprise";

import { ENDPOINT_LIST, findEndpoint, REST_ERROR_STATUS } from "./endpoints";
import { openApiDocument } from "./openapi";
import { decodeCursor, encodeCursor, toPage } from "./paging";

// The OpenAPI document (H7 FR-40) and the endpoint table it is built from.
type Operation = {
  operationId: string; description: string; security: Array<{ token: string[] }>; parameters: Array<{ name?: string; in?: string; required?: boolean; $ref?: string }>;
  requestBody?: { content: { "application/json": { schema: { required?: string[] } } } }; responses: Record<string, unknown>;
};
type Document = { openapi: string; servers: Array<{ url: string }>; paths: Record<string, Record<string, Operation>>; components: { schemas: { Error: unknown } } };

const document = openApiDocument("https://commons.test") as unknown as Document;

describe("openApiDocument", () => {
  it("documents every endpoint once, with its scope, id and responses", () => {
    expect(document.openapi).toBe("3.1.0");
    expect(document.servers).toEqual([{ url: "https://commons.test/api/v1" }]);
    const operations = Object.values(document.paths).flatMap((path) => Object.values(path));
    expect(operations.map((operation) => operation.operationId).sort()).toEqual(ENDPOINT_LIST.map(([operation]) => operation).sort());
    for (const [operation, endpoint] of ENDPOINT_LIST) {
      const documented = document.paths[endpoint.path]![endpoint.method.toLowerCase()]!;
      expect(documented.operationId).toBe(operation);
      expect(documented.security).toEqual([{ token: endpoint.scope ? [endpoint.scope] : [] }]);
      expect(documented.parameters.some((parameter) => parameter.in === "path" && parameter.name === "id" && parameter.required)).toBe(endpoint.path.includes("{id}"));
      expect(documented.responses).toHaveProperty(endpoint.method === "POST" ? "201" : "200");
      for (const status of ["401", "403", "429", "500"]) expect(documented.responses).toHaveProperty(status);
    }
  });

  it("takes query parameters, bodies and defaults from the schemas", () => {
    const list = document.paths["/workspaces/{id}/decisions"]!;
    expect(list.get!.parameters.map((parameter) => parameter.name)).toEqual(["id", "limit", "cursor", "status", "team", "updatedSince", "q"]);
    expect(list.get!.parameters.filter((parameter) => parameter.required).map((parameter) => parameter.name)).toEqual(["id"]);
    expect(list.post!.requestBody!.content["application/json"].schema.required).toEqual(["discussionId", "question"]);
    expect(list.post!.parameters).toContainEqual({ $ref: "#/components/parameters/IdempotencyKey" });
  });

  it("resolves every reference", () => {
    const references = [...JSON.stringify(document).matchAll(/"\$ref":"([^"]+)"/g)].map((match) => match[1]!);
    expect(references.length).toBeGreaterThan(0);
    for (const reference of new Set(references)) {
      const found = reference.replace("#/", "").split("/").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], document);
      expect(found, reference).toBeTruthy();
    }
  });
});

describe("the endpoint table", () => {
  it("finds an endpoint by method and path, with its id", () => {
    expect(findEndpoint("GET", "/me")).toMatchObject({ operation: "getMe", id: "" });
    expect(findEndpoint("POST", "/discussions/c00000000000000000000001/replies")).toMatchObject({ operation: "createReply", id: "c00000000000000000000001" });
    for (const [method, path] of [["DELETE", "/me"], ["GET", "/decisions"], ["GET", "/decisions/.."], ["GET", "/decisions/a%20b"], ["GET", "/me/extra"]] as const) expect(findEndpoint(method, path)).toBeNull();
  });

  it("gives every error code a status the schema accepts", () => {
    for (const code of Object.keys(REST_ERROR_STATUS)) expect(restError.safeParse({ error: { code, message: "No.", requestId: "r1" } }).success).toBe(true);
  });
});

describe("pages of results", () => {
  const rows = ["c0000003", "c0000002", "c0000001"].map((id) => ({ id }));

  it("returns a cursor only when there is more", () => {
    const first = toPage(rows, 2, (row) => row.id);
    expect(first.data).toEqual(["c0000003", "c0000002"]);
    expect(decodeCursor(first.nextCursor!, /^c\d+$/)).toBe("c0000002");
    expect(toPage(rows, 3, (row) => row.id).nextCursor).toBeNull();
  });

  it("refuses a cursor it did not make", () => {
    expect(() => decodeCursor(encodeCursor("'; DROP"), /^[a-z0-9]+$/)).toThrow(expect.objectContaining({ code: "invalid_request", fields: { cursor: expect.any(String) } }));
  });
});
