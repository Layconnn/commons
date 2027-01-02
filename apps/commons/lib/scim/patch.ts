import { USER_SCHEMA } from "./documents";
import { ScimError } from "./errors";
import { attribute, isRecord, readActive, readEmail, readText, type ScimProfile } from "./user";

// PATCH /Users/{id} (H7 FRD, FR-68; RFC 7644, section 3.5.2): add, replace
// and remove, with a path or with an object of attributes. Both forms are in
// use: Okta sends { op: "replace", value: { active: false } }, Microsoft
// Entra ID { op: "Replace", path: "active", value: "False" } and dotted keys
// such as "name.givenName" inside a value.

export const PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

export type ScimState = ScimProfile & { active: boolean };

const MAX_OPERATIONS = 50;
const TEXT = { externalid: "externalId", displayname: "displayName", "name.givenname": "givenName", "name.familyname": "familyName" } as const;
const isText = (name: string): name is keyof typeof TEXT => Object.hasOwn(TEXT, name);
// Real User attributes Commons does not keep: accepted and ignored, so a
// provider's wider mapping never blocks a deactivation in the same request.
const IGNORED = new Set([
  "name.formatted", "name.middlename", "name.honorificprefix", "name.honorificsuffix", "nickname", "profileurl", "title", "usertype",
  "preferredlanguage", "locale", "timezone", "password", "phonenumbers", "ims", "photos", "addresses", "entitlements", "roles", "x509certificates",
]);
const READ_ONLY = new Set(["id", "meta", "groups"]);

const immutable = () => new ScimError(400, "Commons does not change a person's email through SCIM. Deactivate this user and create one with the new address.", "mutability");

// A path without the core schema's prefix, in lower case.
function normalize(path: string): string {
  const name = path.trim().toLowerCase();
  const prefix = `${USER_SCHEMA.toLowerCase()}:`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

function sameEmail(state: ScimState, value: unknown, name: string): void {
  if (readEmail(value, name) !== state.userName) throw immutable();
}

// The primary address of an emails value, in any of the shapes clients send.
function primaryEmail(value: unknown): unknown {
  if (!Array.isArray(value)) return isRecord(value) ? attribute(value, "value") : value;
  const entries = value.filter(isRecord);
  const chosen = entries.find((entry) => attribute(entry, "primary") === true) ?? entries[0];
  return chosen ? attribute(chosen, "value") : undefined;
}

function set(state: ScimState, rawName: string, value: unknown): ScimState {
  const name = normalize(rawName);
  if (name === "active") return { ...state, active: readActive(value) };
  if (isText(name)) {
    return { ...state, [TEXT[name]]: readText(value, rawName) };
  }
  if (name === "name") {
    if (!isRecord(value)) throw new ScimError(400, "name must be an object.", "invalidValue");
    return Object.entries(value).reduce((next, [key, entry]) => set(next, `name.${key}`, entry), state);
  }
  if (name === "username") { sameEmail(state, value, "userName"); return state; }
  // emails, emails.value, emails[type eq "work"] and emails[type eq "work"].value
  if (/^emails(\[[^\]]*\])?(\.value)?$/.test(name)) { sameEmail(state, primaryEmail(value), "emails.value"); return state; }
  if (READ_ONLY.has(name)) throw new ScimError(400, `${rawName} is read-only.`, "mutability");
  const attributeName = name.replace(/\[[^\]]*\]/, "");
  if (name === "schemas" || name.startsWith("urn:") || /^emails\b/.test(attributeName) || IGNORED.has(attributeName) || IGNORED.has(attributeName.split(".")[0]!)) return state;
  throw new ScimError(400, `User has no attribute ${rawName.slice(0, 100)}.`, "noTarget");
}

function remove(state: ScimState, rawName: string): ScimState {
  const name = normalize(rawName);
  if (name === "name") return { ...state, givenName: null, familyName: null };
  if (isText(name)) return set(state, rawName, null);
  if (name === "active" || name === "username" || /^emails\b/.test(name)) throw new ScimError(400, `${rawName.slice(0, 100)} can't be removed.`, "mutability");
  return set(state, rawName, null);
}

// The state after every operation, in order. Throws before anything is
// written, so a request applies whole or not at all.
export function applyPatch(current: ScimState, body: unknown): ScimState {
  if (!isRecord(body)) throw new ScimError(400, "Send a PatchOp object.", "invalidSyntax");
  const schemas = attribute(body, "schemas");
  if (!Array.isArray(schemas) || !schemas.some((schema) => typeof schema === "string" && schema.toLowerCase() === PATCH_SCHEMA.toLowerCase())) {
    throw new ScimError(400, `schemas must include ${PATCH_SCHEMA}.`, "invalidValue");
  }
  const operations = attribute(body, "Operations");
  if (!Array.isArray(operations) || !operations.length || operations.length > MAX_OPERATIONS) {
    throw new ScimError(400, `Operations must hold 1 to ${MAX_OPERATIONS} operations.`, "invalidValue");
  }
  return operations.reduce<ScimState>((state, operation: unknown) => {
    if (!isRecord(operation)) throw new ScimError(400, "Every operation must be an object.", "invalidSyntax");
    const op = attribute(operation, "op");
    const kind = typeof op === "string" ? op.toLowerCase() : "";
    const path = attribute(operation, "path");
    const value = attribute(operation, "value");
    if (path !== undefined && path !== null && typeof path !== "string") throw new ScimError(400, "path must be text.", "invalidValue");
    if (kind === "remove") {
      if (!path) throw new ScimError(400, "A remove operation needs a path.", "noTarget");
      return remove(state, path);
    }
    if (kind !== "add" && kind !== "replace") throw new ScimError(400, "op must be add, replace or remove.", "invalidSyntax");
    if (path) return set(state, path, value);
    if (!isRecord(value)) throw new ScimError(400, "Without a path, value must be an object of attributes.", "invalidValue");
    return Object.entries(value).reduce((next, [key, entry]) => set(next, key, entry), state);
  }, current);
}
