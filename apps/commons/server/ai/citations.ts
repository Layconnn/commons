import type { AiTerms, CitedText } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { readableSourceIds } from "./eligible";
import type { SourceRef } from "./sources";

// Citations or nothing (H6 TDD, AI core; FRD FR-11, FR-48). Every element the
// model writes must cite at least one source id of its request; unknown ids
// are removed, and an element left with none is dropped. Cached output is
// re-checked against what the viewer can read before it is shown.

type Db = Prisma.TransactionClient;

// Paths name the cited elements: "paragraphs[]" (each item of an array),
// "sections[].bullets[]" (nested), "headline" or "outcome" (one object, set
// to null when it loses its citations). An element is an object with
// sources: string[].
export type CitedPath = string;

type Cited = { sources: string[] };

function isCited(value: unknown): value is Cited {
  return Boolean(value) && typeof value === "object" && Array.isArray((value as Cited).sources);
}

function clean(element: Cited, ids: ReadonlySet<string>): Cited | null {
  const sources = [...new Set(element.sources.filter((id) => typeof id === "string" && ids.has(id)))];
  return sources.length ? { ...element, sources } : null;
}

type Walk = { kept: number; dropped: number };

function walk(node: Record<string, unknown>, segments: string[], ids: ReadonlySet<string>): Walk {
  const [segment, ...rest] = segments;
  if (!segment || !node || typeof node !== "object") return { kept: 0, dropped: 0 };
  const isArray = segment.endsWith("[]");
  const key = isArray ? segment.slice(0, -2) : segment;
  const value = node[key];
  const total: Walk = { kept: 0, dropped: 0 };
  if (isArray) {
    if (!Array.isArray(value)) return total;
    const out: unknown[] = [];
    for (const item of value) {
      if (!rest.length) {
        const cleaned = isCited(item) ? clean(item, ids) : null;
        if (cleaned) { out.push(cleaned); total.kept += 1; } else total.dropped += 1;
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const child = walk(item as Record<string, unknown>, rest, ids);
      total.dropped += child.dropped;
      // A container left without any cited element goes with them (a section without bullets).
      if (child.kept > 0) { out.push(item); total.kept += child.kept; }
    }
    node[key] = out;
    return total;
  }
  if (value === null || value === undefined) return total;
  if (!rest.length) {
    const cleaned = isCited(value) ? clean(value, ids) : null;
    node[key] = cleaned;
    return cleaned ? { kept: 1, dropped: 0 } : { kept: 0, dropped: 1 };
  }
  return typeof value === "object" ? walk(value as Record<string, unknown>, rest, ids) : total;
}

// The output with only valid citations, and how many elements survived.
export function validateCited<T>(output: T, paths: CitedPath[], ids: Iterable<string>): { output: T; kept: number; dropped: number } {
  const allowed = new Set(ids);
  const copy = structuredClone(output) as T;
  let kept = 0;
  let dropped = 0;
  for (const path of paths) {
    const result = walk(copy as Record<string, unknown>, path.split("."), allowed);
    kept += result.kept;
    dropped += result.dropped;
  }
  return { output: copy, kept, dropped };
}

// Source ids cited anywhere in the output, for the cited-only source list.
export function citedIds(output: unknown, paths: CitedPath[]): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown, segments: string[]) => {
    const [segment, ...rest] = segments;
    if (!segment || !node || typeof node !== "object") return;
    const isArray = segment.endsWith("[]");
    const value = (node as Record<string, unknown>)[isArray ? segment.slice(0, -2) : segment];
    const items = isArray ? (Array.isArray(value) ? value : []) : [value];
    for (const item of items) {
      if (!rest.length) { if (isCited(item)) for (const id of item.sources) ids.add(id); } else visit(item, rest);
    }
  };
  for (const path of paths) visit(output, path.split("."));
  return ids;
}

// Ids to the 1-based numbers shown next to the text (the pack order).
export function citationNumbers(ids: string[], sources: Pick<SourceRef, "id">[]): number[] {
  const position = new Map(sources.map((source, index) => [source.id, index + 1]));
  return [...new Set(ids.map((id) => position.get(id)).filter((n): n is number => typeof n === "number"))].sort((a, b) => a - b);
}

export function toCitedText(element: { text: string; sources: string[] }, sources: Pick<SourceRef, "id">[]): CitedText {
  return { text: element.text, cites: citationNumbers(element.sources, sources) };
}

// Cached output shown again (FR-48): sources the viewer can no longer read
// are removed, then citations are validated against what is left.
export async function resolveCitations<T>(
  db: Db,
  viewer: { userId: string; terms: AiTerms } | { digestWorkspaceId: string },
  output: T,
  sources: SourceRef[],
  paths: CitedPath[],
): Promise<{ output: T; sources: SourceRef[]; kept: number; dropped: number }> {
  const readable = await readableSourceIds(db, viewer, sources);
  const kept = sources.filter((source) => readable.has(source.id));
  const result = validateCited(output, paths, kept.map((source) => source.id));
  return { ...result, sources: kept };
}
