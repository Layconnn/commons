import { TASK_PREFIX_PATTERN } from "@repo/validators/task";

import { MAX_KEYS_PER_ITEM } from "./limits";

// Task keys (work FRD, FR-2, FR-13, FR-51, FR-55): a workspace prefix and a
// number, "COM-42". Old prefixes stay as aliases, so every reader takes the
// list of prefixes (current first). Pure: used by the server (webhooks,
// search, Cmd-K) and the browser alike.

export type FoundKey = { prefix: string; number: number; key: string };

const MAX_NUMBER_DIGITS = 6;
const CUID = "c[a-z0-9]{20,32}";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Letters A to Z of a word, accents removed ("Équipe" -> "EQUIPE").
function lettersOf(word: string): string {
  return word.normalize("NFKD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z]/g, "");
}

// The proposal on first use (FR-2): the letters of the first word, up to 3,
// padded from the next words; "WS" when that gives fewer than 2.
export function proposePrefix(workspaceName: string): string {
  const words = workspaceName.split(/[\s\-_/.]+/).map(lettersOf).filter(Boolean);
  let prefix = (words[0] ?? "").slice(0, 3);
  for (const word of words.slice(1)) {
    if (prefix.length >= 3) break;
    prefix += word.slice(0, 3 - prefix.length);
  }
  return prefix.length >= 2 ? prefix : "WS";
}

export function isValidPrefix(prefix: string): boolean {
  return TASK_PREFIX_PATTERN.test(prefix);
}

export function formatKey(prefix: string, number: number): string {
  return `${prefix}-${number}`;
}

// Prefixes as a regular expression alternation, longest first so "COMM"
// wins over "COM" at the same place.
function prefixAlternation(prefixes: readonly string[]): string | null {
  const unique = [...new Set(prefixes.map((prefix) => prefix.toUpperCase()).filter(isValidPrefix))];
  if (!unique.length) return null;
  return unique.sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
}

// A whole input that is one key of these prefixes ("com-42" too), or null.
export function parseKey(text: string, prefixes: readonly string[]): FoundKey | null {
  const alternation = prefixAlternation(prefixes);
  if (!alternation) return null;
  const match = new RegExp(`^\\s*(${alternation})-(\\d{1,${MAX_NUMBER_DIGITS}})\\s*$`, "i").exec(text);
  if (!match) return null;
  const prefix = match[1]!.toUpperCase();
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return { prefix, number, key: formatKey(prefix, number) };
}

// Keys a key may not touch on either side: letters and digits. Underscores,
// slashes and hyphens separate ("feature/com-42-search" names COM-42).
const keyPattern = (alternation: string) => new RegExp(`(?<![A-Za-z0-9])(${alternation})-(\\d{1,${MAX_NUMBER_DIGITS}})(?![0-9A-Za-z])`, "gi");

// Every key in a text (FR-51): case-insensitive, de-duplicated in order of
// first appearance, at most 20.
export function findKeys(text: string, prefixes: readonly string[]): FoundKey[] {
  const alternation = prefixAlternation(prefixes);
  if (!alternation || !text) return [];
  const found = new Map<string, FoundKey>();
  for (const match of text.matchAll(keyPattern(alternation))) {
    const prefix = match[1]!.toUpperCase();
    const number = Number(match[2]);
    if (number < 1) continue;
    const key = formatKey(prefix, number);
    if (!found.has(key)) found.set(key, { prefix, number, key });
    if (found.size >= MAX_KEYS_PER_ITEM) break;
  }
  return [...found.values()];
}

// Keys preceded by a closing keyword (FR-51, F13.2): close, closes, closed,
// fix, fixes, fixed, resolve, resolves, resolved, with an optional colon.
export function findClosingKeys(text: string, prefixes: readonly string[]): FoundKey[] {
  const alternation = prefixAlternation(prefixes);
  if (!alternation || !text) return [];
  const pattern = new RegExp(`(?<![A-Za-z0-9])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s*:?\\s+(${alternation})-(\\d{1,${MAX_NUMBER_DIGITS}})(?![0-9A-Za-z])`, "gi");
  const found = new Map<string, FoundKey>();
  for (const match of text.matchAll(pattern)) {
    const prefix = match[1]!.toUpperCase();
    const number = Number(match[2]);
    if (number < 1) continue;
    const key = formatKey(prefix, number);
    if (!found.has(key)) found.set(key, { prefix, number, key });
    if (found.size >= MAX_KEYS_PER_ITEM) break;
  }
  return [...found.values()];
}

const SLUG_MAX = 40;

// "Copy branch name" (FR-55): "com-42-add-search-index", lower case; the
// slug is the title's ASCII words joined by hyphens, cut at a word to 40.
export function branchName(prefix: string, number: number, title: string): string {
  const words = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let slug = "";
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > SLUG_MAX) {
      if (!slug) slug = word.slice(0, SLUG_MAX);
      break;
    }
    slug = next;
  }
  const key = formatKey(prefix, number).toLowerCase();
  return slug ? `${key}-${slug}` : key;
}

// Commons decision links in a text (FR-51): /workspace/<id>/decisions/<id>
// on this app's origin only, de-duplicated, at most 20.
export function findDecisionUrls(text: string, origin: string): { workspaceId: string; decisionId: string }[] {
  if (!text || !origin) return [];
  let base: string;
  try {
    base = new URL(origin).origin;
  } catch {
    return [];
  }
  const pattern = new RegExp(`${escapeRegExp(base)}/workspace/(${CUID})/decisions/(${CUID})(?![a-z0-9])`, "g");
  const found = new Map<string, { workspaceId: string; decisionId: string }>();
  for (const match of text.matchAll(pattern)) {
    const workspaceId = match[1]!;
    const decisionId = match[2]!;
    if (!found.has(decisionId)) found.set(decisionId, { workspaceId, decisionId });
    if (found.size >= MAX_KEYS_PER_ITEM) break;
  }
  return [...found.values()];
}
