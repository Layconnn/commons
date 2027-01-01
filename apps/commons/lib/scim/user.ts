import { z } from "zod";

import { USER_SCHEMA } from "./documents";
import { ScimError } from "./errors";

// A person as SCIM sees them (H7 FRD, FR-66 to FR-68; RFC 7643, section 4.1):
// reading what a client sends, and writing what it gets back. Attributes
// Commons does not keep (title, phone numbers, the enterprise extension,
// password) are ignored, as the RFC allows, and never stored or logged.

export type ScimProfile = {
  // The email, in lower case. It never changes through SCIM.
  userName: string;
  externalId: string | null;
  givenName: string | null;
  familyName: string | null;
  displayName: string | null;
};

const EMAIL_MAX = 320;
const TEXT_MAX = 200;
const email = z.string().trim().toLowerCase().max(EMAIL_MAX).pipe(z.email());

const refuse = (detail: string) => new ScimError(400, detail, "invalidValue");

export function readEmail(value: unknown, attribute = "userName"): string {
  const parsed = email.safeParse(value);
  if (!parsed.success) throw refuse(`${attribute} must be an email address.`);
  return parsed.data;
}

// A text attribute: null and "" clear it.
export function readText(value: unknown, attribute: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw refuse(`${attribute} must be text.`);
  const text = value.trim();
  if (text.length > TEXT_MAX) throw refuse(`${attribute} can be at most ${TEXT_MAX} characters.`);
  return text || null;
}

// Microsoft Entra ID sends "True" and "False".
export function readActive(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string" && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  throw refuse("active must be true or false.");
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// SCIM attribute names are case-insensitive (RFC 7643, section 2.1).
export function attribute(object: Record<string, unknown>, name: string): unknown {
  if (name in object) return object[name];
  const key = Object.keys(object).find((entry) => entry.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : object[key];
}

// The body of POST /Users and PUT /Users/{id}. active is undefined when left out.
export function readUser(body: unknown): { profile: ScimProfile; active: boolean | undefined } {
  if (!isRecord(body)) throw new ScimError(400, "Send a User object.", "invalidSyntax");
  const schemas = attribute(body, "schemas");
  if (!Array.isArray(schemas) || !schemas.some((schema) => typeof schema === "string" && schema.toLowerCase() === USER_SCHEMA.toLowerCase())) {
    throw refuse(`schemas must include ${USER_SCHEMA}.`);
  }
  const name = attribute(body, "name");
  if (name !== undefined && name !== null && !isRecord(name)) throw refuse("name must be an object.");
  const names = isRecord(name) ? name : {};
  const active = attribute(body, "active");
  return {
    profile: {
      userName: readEmail(attribute(body, "userName")),
      externalId: readText(attribute(body, "externalId"), "externalId"),
      givenName: readText(attribute(names, "givenName"), "name.givenName"),
      familyName: readText(attribute(names, "familyName"), "name.familyName"),
      displayName: readText(attribute(body, "displayName"), "displayName") ?? readText(attribute(names, "formatted"), "name.formatted"),
    },
    active: active === undefined || active === null ? undefined : readActive(active),
  };
}

const fullName = (profile: Pick<ScimProfile, "givenName" | "familyName">) => [profile.givenName, profile.familyName].filter(Boolean).join(" ") || null;

// The name a managed account shows in Commons (60 characters, like a profile's).
export function accountName(profile: Pick<ScimProfile, "givenName" | "familyName" | "displayName">): string | null {
  return (profile.displayName ?? fullName(profile))?.slice(0, 60).trim() || null;
}

export type ScimRecord = ScimProfile & { id: string; active: boolean; accountName: string | null; createdAt: Date; updatedAt: Date };

export function userResource(record: ScimRecord, baseUrl: string) {
  const formatted = fullName(record) ?? record.displayName ?? record.accountName;
  const displayName = record.displayName ?? fullName(record) ?? record.accountName;
  return {
    schemas: [USER_SCHEMA],
    id: record.id,
    ...(record.externalId ? { externalId: record.externalId } : {}),
    userName: record.userName,
    ...(formatted ? { name: { formatted, ...(record.givenName ? { givenName: record.givenName } : {}), ...(record.familyName ? { familyName: record.familyName } : {}) } } : {}),
    ...(displayName ? { displayName } : {}),
    active: record.active,
    emails: [{ value: record.userName, type: "work", primary: true }],
    meta: { resourceType: "User", created: record.createdAt.toISOString(), lastModified: record.updatedAt.toISOString(), location: `${baseUrl}/Users/${record.id}` },
  };
}

// ?attributes= and ?excludedAttributes= (RFC 7644, section 3.9), by top-level
// attribute; schemas and id are always returned.
const ALWAYS = new Set(["schemas", "id"]);
export function pickAttributes<T extends object>(resource: T, attributes: string | null, excluded: string | null): Partial<T> {
  const names = (list: string) => new Set(list.split(",").map((entry) => {
    const name = entry.trim().toLowerCase();
    const prefix = `${USER_SCHEMA.toLowerCase()}:`;
    return (name.startsWith(prefix) ? name.slice(prefix.length) : name).split(".")[0]!;
  }).filter(Boolean));
  if (attributes) {
    const wanted = names(attributes);
    return Object.fromEntries(Object.entries(resource).filter(([key]) => ALWAYS.has(key) || wanted.has(key.toLowerCase()))) as Partial<T>;
  }
  if (excluded) {
    const dropped = names(excluded);
    return Object.fromEntries(Object.entries(resource).filter(([key]) => ALWAYS.has(key) || !dropped.has(key.toLowerCase()))) as Partial<T>;
  }
  return resource;
}
