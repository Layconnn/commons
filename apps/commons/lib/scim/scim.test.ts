import { describe, expect, it } from "vitest";

import { ENTERPRISE_USER, FULL_USER } from "./scim.fixtures";
import { listResponse, serviceProviderConfig, USER_SCHEMA, userResourceType, userSchema } from "./documents";
import { ERROR_SCHEMA, ScimError, scimErrorBody } from "./errors";
import { parseFilter } from "./filter";
import { applyPatch, PATCH_SCHEMA, type ScimState } from "./patch";
import { accountName, pickAttributes, readUser, userResource } from "./user";

const problem = (work: () => unknown): string => {
  try { work(); } catch (error) {
    if (error instanceof ScimError) return `${error.status} ${error.scimType}`;
    throw error;
  }
  return "accepted";
};

describe("SCIM filters (H7 FR-66)", () => {
  it("reads eq on userName, externalId and emails.value, joined by and", () => {
    expect(parseFilter('userName eq "Ada@Acme.com"')).toEqual([{ attribute: "userName", value: "ada@acme.com" }]);
    expect(parseFilter(`USERNAME EQ "a@b.co" AND externalId eq "00uA"`)).toEqual([{ attribute: "userName", value: "a@b.co" }, { attribute: "externalId", value: "00uA" }]);
    expect(parseFilter(`${USER_SCHEMA}:emails.value eq "a@b.co"`)).toEqual([{ attribute: "email", value: "a@b.co" }]);
    expect(parseFilter('externalId eq "say \\"hi\\" and go"')).toEqual([{ attribute: "externalId", value: 'say "hi" and go' }]);
  });

  it("refuses everything else instead of ignoring it", () => {
    for (const filter of [
      "userName", 'userName co "ada"', 'userName eq ada@acme.com', 'title eq "CTO"', 'userName eq "a" or externalId eq "b"', '(userName eq "a")',
      'userName eq "a" and', 'userName eq "a" externalId eq "b"', "userName pr", 'not (userName eq "a")', 'constructor eq "a"', `userName eq "${"a".repeat(1_000)}"`,
    ]) expect(problem(() => parseFilter(filter)), filter).toBe("400 invalidFilter");
  });
});

describe("SCIM users (H7 FR-66 to FR-68)", () => {
  it("reads the RFC's full user and the enterprise extension, keeping only what Commons stores", () => {
    const { profile, active } = readUser(FULL_USER);
    expect(profile).toEqual({ userName: "bjensen@example.com", externalId: "701984", givenName: "Barbara", familyName: "Jensen", displayName: "Babs Jensen" });
    expect(active).toBe(true);
    expect(JSON.stringify(readUser(ENTERPRISE_USER))).not.toContain("t1meMa$heen");
  });

  it("refuses a userName that is no email, a missing schema and a wrong type", () => {
    const body = { schemas: [USER_SCHEMA], userName: "ada@acme.com" };
    expect(problem(() => readUser(body))).toBe("accepted");
    expect(problem(() => readUser({ ...body, userName: "ada" }))).toBe("400 invalidValue");
    expect(problem(() => readUser({ userName: "ada@acme.com" }))).toBe("400 invalidValue");
    expect(problem(() => readUser({ ...body, active: "maybe" }))).toBe("400 invalidValue");
    expect(problem(() => readUser({ ...body, displayName: { a: 1 } }))).toBe("400 invalidValue");
    expect(problem(() => readUser([]))).toBe("400 invalidSyntax");
  });

  it("writes the resource, and only the attributes asked for", () => {
    const at = new Date("2027-01-02T10:00:00Z");
    const resource = userResource({ id: "u1", userName: "ada@acme.com", externalId: null, givenName: null, familyName: null, displayName: null, active: true, accountName: "Ada Lovelace", createdAt: at, updatedAt: at }, "https://c.test/api/scim/v2");
    expect(resource).toEqual({
      schemas: [USER_SCHEMA], id: "u1", userName: "ada@acme.com", name: { formatted: "Ada Lovelace" }, displayName: "Ada Lovelace", active: true,
      emails: [{ value: "ada@acme.com", type: "work", primary: true }],
      meta: { resourceType: "User", created: at.toISOString(), lastModified: at.toISOString(), location: "https://c.test/api/scim/v2/Users/u1" },
    });
    expect(Object.keys(pickAttributes(resource, `${USER_SCHEMA}:userName,name.givenName`, null))).toEqual(["schemas", "id", "userName", "name"]);
    expect(Object.keys(pickAttributes(resource, null, "emails, meta,id"))).toEqual(["schemas", "id", "userName", "name", "displayName", "active"]);
  });

  it("names a managed account by display name, then given and family name, within 60 characters", () => {
    expect(accountName({ givenName: "Ada", familyName: "Lovelace", displayName: null })).toBe("Ada Lovelace");
    expect(accountName({ givenName: "Ada", familyName: null, displayName: "Countess" })).toBe("Countess");
    expect(accountName({ givenName: null, familyName: null, displayName: null })).toBeNull();
    expect(accountName({ givenName: null, familyName: null, displayName: "x".repeat(200) })).toHaveLength(60);
  });
});

describe("SCIM patch (H7 FR-68)", () => {
  const current: ScimState = { userName: "ada@acme.com", externalId: "00u1", givenName: "Ada", familyName: "Byron", displayName: "Ada Byron", active: true };
  const patch = (...operations: unknown[]) => applyPatch(current, { schemas: [PATCH_SCHEMA], Operations: operations });

  it("takes Okta's forms: a value object, and a path", () => {
    expect(patch({ op: "replace", value: { active: false } }).active).toBe(false);
    expect(patch({ op: "replace", path: "active", value: false }).active).toBe(false);
  });

  it("takes Entra ID's forms: capitalized ops, text booleans, dotted keys and filtered paths", () => {
    expect(patch(
      { op: "Replace", path: "active", value: "False" },
      { op: "Add", path: 'emails[type eq "work"].value', value: "ADA@acme.com" },
      { op: "Replace", path: "name.familyName", value: "Lovelace" },
      { op: "Add", value: { externalId: "e-9", "name.givenName": "Augusta", "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department": "Maths" } },
      { op: "Replace", path: "title", value: "Countess" },
      { op: "Replace", path: 'phoneNumbers[type eq "work"].value', value: "555" },
    )).toEqual({ ...current, active: false, familyName: "Lovelace", externalId: "e-9", givenName: "Augusta" });
  });

  it("adds and removes names, in order", () => {
    expect(patch({ op: "replace", path: "name", value: { givenName: "A", familyName: "L", formatted: "A L" } })).toMatchObject({ givenName: "A", familyName: "L" });
    expect(patch({ op: "remove", path: "name" }, { op: "remove", path: "externalId" }, { op: "add", path: "displayName", value: "Ada" })).toEqual({ ...current, givenName: null, familyName: null, externalId: null, displayName: "Ada" });
  });

  it("refuses what it can't do, before anything is written", () => {
    expect(problem(() => patch({ op: "replace", path: "userName", value: "new@acme.com" }))).toBe("400 mutability");
    expect(problem(() => patch({ op: "replace", path: "emails", value: [{ value: "x@acme.com" }, { value: "new@acme.com", primary: true }] }))).toBe("400 mutability");
    expect(problem(() => patch({ op: "replace", path: "id", value: "u2" }))).toBe("400 mutability");
    expect(problem(() => patch({ op: "remove", path: "active" }))).toBe("400 mutability");
    expect(problem(() => patch({ op: "remove" }))).toBe("400 noTarget");
    expect(problem(() => patch({ op: "replace", path: "shoeSize", value: 4 }))).toBe("400 noTarget");
    expect(problem(() => patch({ op: "replace", path: "constructor", value: "x" }))).toBe("400 noTarget");
    expect(problem(() => patch({ op: "move", path: "active", value: true }))).toBe("400 invalidSyntax");
    expect(problem(() => patch({ op: "replace", value: false }))).toBe("400 invalidValue");
    expect(problem(() => patch())).toBe("400 invalidValue");
    expect(problem(() => applyPatch(current, { Operations: [{ op: "replace", value: { active: false } }] }))).toBe("400 invalidValue");
  });
});

describe("SCIM documents (H7 FR-65, FR-69)", () => {
  it("declares Users only, patch and filters, and nothing else", () => {
    const config = serviceProviderConfig("https://c.test/api/scim/v2");
    expect([config.patch.supported, config.filter, config.bulk.supported, config.changePassword.supported, config.sort.supported, config.etag.supported]).toEqual([true, { supported: true, maxResults: 100 }, false, false, false, false]);
    expect(config.authenticationSchemes.map((scheme) => scheme.type)).toEqual(["oauthbearertoken"]);
    expect(userResourceType("b").schema).toBe(USER_SCHEMA);
    expect(userSchema("b").attributes.map((entry) => entry.name)).toEqual(["userName", "name", "displayName", "active", "emails"]);
    expect(listResponse([1, 2], 9, 3)).toMatchObject({ totalResults: 9, startIndex: 3, itemsPerPage: 2, Resources: [1, 2] });
  });

  it("writes errors in the SCIM schema, with the status as text", () => {
    expect(scimErrorBody(new ScimError(409, "Taken.", "uniqueness"))).toEqual({ schemas: [ERROR_SCHEMA], status: "409", scimType: "uniqueness", detail: "Taken." });
    expect(scimErrorBody(new ScimError(404, "None."))).not.toHaveProperty("scimType");
  });
});
