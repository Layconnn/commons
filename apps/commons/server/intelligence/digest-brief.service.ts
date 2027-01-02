import { digestBriefOutputSchema, type DigestBriefOutput } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { BRIEF_MAX_CHANGES, BRIEF_MIN_CHANGES, SOURCE_CHARS, TIMEOUT_MS } from "../../lib/ai/limits";
import { collectChanges, toSource } from "../ai/changes";
import { validateCited } from "../ai/citations";
import { aiConfigured, currentTermsVersion } from "../ai/config";
import { readableSourceIds } from "../ai/eligible";
import { trimPack } from "../ai/retrieve";
import { runAi } from "../ai/run";
import type { SourceRef } from "../ai/sources";
import { prisma, prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { captureError } from "../observability/sentry";
import { DIGEST_SYSTEM, digestPrompt } from "./prompts/digest";

// Smart digest (H6 TDD, Features, row 7; FRD FR-43 to FR-45): one shared
// brief per workspace with AI on and UTC day, from sources every member can
// read; the digest shows it as "In brief" to members whose aiDigest is on.

type Db = Prisma.TransactionClient;

export type DigestBriefSentence = { text: string; links: { label: string; href: string }[] };
export type DigestBrief = { workspace: { id: string; name: string }; sentences: DigestBriefSentence[] };

const DAY_MS = 24 * 60 * 60 * 1000;
// A workspace is started only with at least this long left before the
// deadline; its call gets what is left, up to TIMEOUT_MS (FR-45).
export const MIN_BRIEF_CALL_MS = 5_000;
// Outcomes where the model answered and another try the same day would
// answer the same: no second call that day (FR-43). Busy, limited,
// unavailable and timed-out calls are tried again by a later run.
const FINAL_OUTCOMES = ["OK", "NOT_FOUND", "INVALID"] as const;

// The UTC calendar day a brief belongs to.
export const digestBriefDay = (now: Date) => now.toISOString().slice(0, 10);

function dayRange(day: string): { gte: Date; lt: Date } {
  const start = new Date(`${day}T00:00:00.000Z`);
  return { gte: start, lt: new Date(start.getTime() + DAY_MS) };
}

// A brief of that day, shared (no member).
const briefOf = (day: string): Prisma.AiCacheWhereInput => ({ feature: "DIGEST", userId: null, createdAt: dayRange(day) });

export type PrepareOptions = {
  // Limits a run to some workspaces; tests use it to stay independent.
  onlyWorkspaceIds?: string[];
};

export type PrepareResult = { prepared: number; existing: number; skipped: number; failed: number };

type Outcome = keyof PrepareResult;

// One workspace, under a lock for (workspace, day) so overlapping runs and
// retries make it at most once (FR-43). A refused or failed model call is
// not an error here: runAi has written its usage row, and there is no brief.
async function briefWorkspace(tx: Db, workspaceId: string, now: Date, day: string, timeoutMs: number): Promise<Outcome> {
  const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${`digest-brief:${workspaceId}:${day}`})) AS "locked"`;
  if (!lock?.locked) return "existing";
  const [done, tried] = await Promise.all([
    tx.aiCache.count({ where: { workspaceId, ...briefOf(day) } }),
    tx.aiUsage.count({ where: { workspaceId, userId: null, feature: "DIGEST", outcome: { in: [...FINAL_OUTCOMES] }, createdAt: dayRange(day) } }),
  ]);
  if (done) return "existing";
  if (tried) return "skipped";
  const { changes } = await collectChanges(tx, { workspaceId, from: new Date(now.getTime() - DAY_MS), to: now, limit: BRIEF_MAX_CHANGES, digest: true });
  const eligible = changes.filter((change) => change.eligible);
  // Too little to sum up: no brief, and no model call (FR-43).
  if (eligible.length < BRIEF_MIN_CHANGES) return "skipped";
  const workspace = await tx.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
  if (!workspace) return "skipped";
  const sources = trimPack(eligible.map((change) => toSource(change, workspaceId)), SOURCE_CHARS.DIGEST, BRIEF_MAX_CHANGES);
  try {
    const result = await runAi({
      feature: "DIGEST", db: tx, viewer: null, workspaceId, schema: digestBriefOutputSchema,
      system: DIGEST_SYSTEM, buildPrompt: digestPrompt(workspace.name, day), sources,
      cacheKeyParts: [day], shared: true, timeoutMs, citedElements: ["sentences[]"], now,
    });
    return result.status === "ok" ? "prepared" : "skipped";
  } catch (error) {
    if (error instanceof AppError) return "failed";
    throw error;
  }
}

// Called by the digest run route before runDigest; never throws, never waits
// past deadline (FR-45). Workspaces with AI on and the current terms and no
// brief today, one at a time.
export async function prepareDigestBriefs(now: Date, deadline: number, options: PrepareOptions = {}): Promise<PrepareResult> {
  const result: PrepareResult = { prepared: 0, existing: 0, skipped: 0, failed: 0 };
  if (!aiConfigured()) return result;
  const day = digestBriefDay(now);
  try {
    const workspaces = await prisma.workspace.findMany({
      where: {
        aiEnabled: true,
        aiTermsVersion: currentTermsVersion(),
        aiCache: { none: briefOf(day) },
        ...(options.onlyWorkspaceIds ? { id: { in: options.onlyWorkspaceIds } } : {}),
      },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    for (const { id } of workspaces) {
      const left = deadline - Date.now();
      if (left < MIN_BRIEF_CALL_MS) break;
      const timeoutMs = Math.min(TIMEOUT_MS, left);
      try {
        const outcome = await prisma.$transaction((tx) => briefWorkspace(tx, id, now, day, timeoutMs), { maxWait: 5_000, timeout: timeoutMs + 10_000 });
        result[outcome] += 1;
      } catch (error) {
        // Trouble with one workspace; the others and the digest go on.
        captureError(error, { area: "digest-brief" });
        result.failed += 1;
      }
    }
  } catch (error) {
    captureError(error, { area: "digest-brief" });
  }
  return result;
}

// The words of each link in the email (FRD F9).
function linkLabel(ref: SourceRef): string {
  switch (ref.type) {
    case "decision": return "Decision";
    case "discussion":
    case "comment": return "Discussion";
    case "message": return ref.title.startsWith("#") ? ref.title : "Channel";
    case "page": return "Page";
  }
}

// The briefs a member's digest shows, in the order of workspaceIds:
// citations they can no longer read dropped, and a sentence left with none
// dropped (FR-44). Only workspaces they belong to that still have AI on
// with the current terms.
export async function digestBriefsFor(userId: string, workspaceIds: string[], day: string, db: Db = prismaTx): Promise<DigestBrief[]> {
  if (!workspaceIds.length || !aiConfigured()) return [];
  const rows = await db.aiCache.findMany({
    where: {
      workspaceId: { in: workspaceIds }, ...briefOf(day),
      workspace: { aiEnabled: true, aiTermsVersion: currentTermsVersion(), members: { some: { userId } } },
    },
    orderBy: { createdAt: "desc" },
    select: { workspaceId: true, output: true, sources: true, workspace: { select: { id: true, name: true } } },
  });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!latest.has(row.workspaceId)) latest.set(row.workspaceId, row);
  const briefs: DigestBrief[] = [];
  for (const workspaceId of workspaceIds) {
    const row = latest.get(workspaceId);
    if (!row) continue;
    const parsed = digestBriefOutputSchema.safeParse(row.output);
    if (!parsed.success) continue;
    const sources = row.sources as unknown as SourceRef[];
    // Readable by this member today, and still something every member can read.
    const [readable, shared] = await Promise.all([
      readableSourceIds(db, { userId, terms: "paid" }, sources),
      readableSourceIds(db, { digestWorkspaceId: workspaceId }, sources),
    ]);
    const byId = new Map(sources.filter((source) => readable.has(source.id) && shared.has(source.id)).map((source) => [source.id, source]));
    const { output } = validateCited<DigestBriefOutput>(parsed.data, ["sentences[]"], byId.keys());
    const sentences = output.sentences.flatMap((sentence): DigestBriefSentence[] => {
      const links = new Map<string, { label: string; href: string }>();
      for (const id of sentence.sources) {
        const ref = byId.get(id);
        if (ref && !links.has(ref.href)) links.set(ref.href, { label: linkLabel(ref), href: ref.href });
      }
      const text = sentence.text.trim();
      return text && links.size ? [{ text, links: [...links.values()] }] : [];
    });
    if (sentences.length) briefs.push({ workspace: row.workspace, sentences });
  }
  return briefs;
}
