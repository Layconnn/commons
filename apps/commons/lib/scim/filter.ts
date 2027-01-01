import { USER_SCHEMA } from "./documents";
import { ScimError } from "./errors";

// The filters GET /Users understands (H7 FRD, FR-66; RFC 7644, section
// 3.4.2.2): userName, externalId and emails.value with "eq", joined by "and".
// That is what identity providers use to find a person before creating one.
// Anything else is refused, never ignored: a dropped condition would answer
// with people the caller did not ask about.

export type ScimCondition = { attribute: "userName" | "externalId" | "email"; value: string };

const MAX_LENGTH = 1_000;
const MAX_CONDITIONS = 5;
// attribute op "value", where the value is a JSON string.
const CONDITION = /^\s*([^\s"]+)\s+([a-z]{2})\s+("(?:[^"\\]|\\.)*")/i;
const AND = /^\s+and\s+(?=\S)/i;

// Attribute names are case-insensitive and may carry the schema's name.
const ATTRIBUTES: ReadonlyMap<string, ScimCondition["attribute"]> = new Map([["username", "userName"], ["externalid", "externalId"], ["emails.value", "email"], ["emails", "email"]]);
const attributeOf = (raw: string) => {
  const name = raw.toLowerCase();
  const prefix = `${USER_SCHEMA.toLowerCase()}:`;
  return ATTRIBUTES.get(name.startsWith(prefix) ? name.slice(prefix.length) : name);
};

const refuse = () => new ScimError(400, 'Use userName, externalId or emails.value with eq and a quoted value, such as userName eq "ada@acme.com", joined by and.', "invalidFilter");

export function parseFilter(text: string): ScimCondition[] {
  if (text.length > MAX_LENGTH) throw refuse();
  const conditions: ScimCondition[] = [];
  let rest = text;
  for (;;) {
    const match = CONDITION.exec(rest);
    const attribute = match ? attributeOf(match[1]!) : undefined;
    if (!match || !attribute || match[2]!.toLowerCase() !== "eq" || conditions.length === MAX_CONDITIONS) throw refuse();
    let value: unknown;
    try { value = JSON.parse(match[3]!); } catch { throw refuse(); }
    // Email addresses are kept in lower case; externalId is case-exact.
    conditions.push({ attribute, value: attribute === "externalId" ? String(value) : String(value).trim().toLowerCase() });
    rest = rest.slice(match[0].length);
    if (!rest.trim()) return conditions;
    const and = AND.exec(rest);
    if (!and) throw refuse();
    rest = rest.slice(and[0].length);
  }
}
