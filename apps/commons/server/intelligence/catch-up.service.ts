import {
  briefOutputSchema,
  type BriefOutput,
  type BriefResult,
  type CachedBriefView,
  type CatchUpBrief,
  type CatchUpChanges,
  type CatchUpChangesInput,
  type CatchUpHomeCard,
  type CatchUpWindow,
} from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { BRIEF_MAX_CHANGES, BRIEF_MIN_CHANGES, CATCH_UP_MAX_DAYS, SOURCE_CHARS } from "../../lib/ai/limits";
import { latestCache, type CachedOutput } from "../ai/cache";
import { changeSections, collectChanges, toSource, type Change } from "../ai/changes";
import { citedIds, resolveCitations, toCitedText, type CitedPath } from "../ai/citations";
import { aiTerms } from "../ai/config";
import { runAi } from "../ai/run";
import { numberSources, sourceViews, type SourceRef } from "../ai/sources";
import { aiState, WORKSPACE_NOT_FOUND } from "../ai/state";
import { visitFallback } from "../ai/visits";
import { prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { BRIEF_SYSTEM, briefPrompt } from "./prompts/brief";
import { fullMemberWhere } from "../enterprise/membership";

// Catch me up (H6 TDD, Catch me up; FRD FR-17 to FR-24). What changed in a
// workspace since the member's last visit (or a preset window), the Home
// cards, the brief and "mark as caught up". Only brief calls the model; the
// queries read stored results and count rows, so live notices can refetch
// them freely (FR-22). What changed needs no AI and works whatever the AI
// state. markCaughtUp's live notice (catchup.changed, personal) is emitted
// by server/live/personal.ts; a new brief emits catchup.brief (personal) so
// the member's other tabs show it.

type Db = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
const PRESET_DAYS: Record<Exclude<CatchUpWindow, "visit">, number> = { day: 1, "3days": 3, week: 7 };
// When the last visit is too long ago, the window shows the last week (FR-18).
const CAPPED_DAYS = 7;
// Home shows a card for at most this many workspaces, most recently active first.
const HOME_CARDS_MAX = 12;
const BRIEF_PATHS: CitedPath[] = ["headline", "sections[].bullets[]"];

const WINDOW_WORDS: Record<CatchUpWindow, string> = {
  visit: "since the member's last visit",
  day: "in the last day",
  "3days": "in the last 3 days",
  week: "in the last week",
};

export type CatchUpSpan = { window: CatchUpWindow; from: Date; to: Date; capped: boolean; key: string };

// What the brief's cache row remembers beside the model output, so
// cachedBrief finds it for the same window after new changes arrive.
type BriefMeta = { window: string; changeCount: number };
type StoredBrief = BriefOutput & { catchUp?: BriefMeta };

type MemberWindow = { catchUpFrom: Date | null; createdAt: Date };

async function membership(db: Db, userId: string, workspaceId: string): Promise<MemberWindow> {
  const member = await db.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, userId),
    select: { catchUpFrom: true, createdAt: true },
  });
  if (!member) throw new AppError("NOT_FOUND", WORKSPACE_NOT_FOUND);
  return member;
}

// FR-18: "Since your last visit" starts at catchUpFrom (or the join date or
// 7 days ago before any visit), capped at 14 days, when the window becomes
// the last week; presets end now. key names the window for the brief's
// cache: the visit's start, or the preset.
export function catchUpSpan(window: CatchUpWindow, member: MemberWindow, now: Date): CatchUpSpan {
  if (window !== "visit") {
    return { window, from: new Date(now.getTime() - PRESET_DAYS[window] * DAY_MS), to: now, capped: false, key: window };
  }
  const start = member.catchUpFrom ?? visitFallback(member.createdAt, now);
  if (now.getTime() - start.getTime() > CATCH_UP_MAX_DAYS * DAY_MS) {
    return { window, from: new Date(now.getTime() - CAPPED_DAYS * DAY_MS), to: now, capped: true, key: "visit:capped" };
  }
  return { window, from: start, to: now, capped: false, key: `visit:${start.toISOString()}` };
}

// FR-21: at most 60 eligible changes, decisions first (collectChanges'
// order), within the brief's source budget.
export function briefChanges(changes: Change[]): Change[] {
  const picked: Change[] = [];
  let chars = 0;
  for (const change of changes) {
    if (!change.eligible) continue;
    const size = change.title.length + (change.detail?.length ?? 0) + change.excerpt.length;
    if (picked.length >= BRIEF_MAX_CHANGES || chars + size > SOURCE_CHARS.CATCH_UP) break;
    picked.push(change);
    chars += size;
  }
  return picked;
}

function briefView(output: StoredBrief, sources: SourceRef[], row: { sourceHash: string; createdAt: Date; usageId: bigint | string | null }, changeCount: number): CatchUpBrief {
  return {
    headline: output.headline ? toCitedText(output.headline, sources) : { text: "", cites: [] },
    sections: output.sections.map((section) => ({ title: section.title, bullets: section.bullets.map((bullet) => toCitedText(bullet, sources)) })),
    sources: sourceViews(sources, citedIds(output, BRIEF_PATHS)),
    changeCount,
    sourceHash: row.sourceHash,
    createdAt: row.createdAt.toISOString(),
    usageId: row.usageId === null ? null : String(row.usageId),
  };
}

// The stored output without Catch me up's own bookkeeping.
function modelOutput(output: StoredBrief): BriefOutput {
  const { catchUp: _meta, ...rest } = output;
  void _meta;
  return rest;
}

export const catchUpService = {
  // FR-24: one card per workspace with changes since the member's last
  // visit. Counts only, no text, no AI.
  async homeCards(userId: string, db: Db = prismaTx, now = new Date()): Promise<CatchUpHomeCard[]> {
    const memberships = await db.workspaceMember.findMany({
      where: fullMemberWhere(undefined, userId),
      select: { workspaceId: true, catchUpFrom: true, createdAt: true, workspace: { select: { name: true } } },
      orderBy: [{ lastActiveAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: HOME_CARDS_MAX,
    });
    const terms = aiTerms();
    const cards = await Promise.all(memberships.map(async (member) => {
      const span = catchUpSpan("visit", member, now);
      const { total } = await collectChanges(db, { viewer: { userId, terms }, workspaceId: member.workspaceId, from: span.from, to: now, countOnly: true });
      return { workspaceId: member.workspaceId, workspaceName: member.workspace.name, count: total, since: span.from.toISOString() };
    }));
    return cards.filter((card) => card.count > 0);
  },

  // FR-18, FR-19: What changed in the window, grouped by section.
  async changes(userId: string, input: CatchUpChangesInput, db: Db = prismaTx, now = new Date()): Promise<CatchUpChanges> {
    const span = catchUpSpan(input.window, await membership(db, userId, input.workspaceId), now);
    const { changes, total } = await collectChanges(db, { viewer: { userId, terms: aiTerms() }, workspaceId: input.workspaceId, from: span.from, to: span.to });
    return { window: input.window, from: span.from.toISOString(), to: span.to.toISOString(), capped: span.capped, total, sections: changeSections(changes) };
  },

  // FR-22: the brief made for this window, if any, with citations the member
  // can still read, and how many changes arrived since (a count, no model).
  async cachedBrief(userId: string, input: CatchUpChangesInput, db: Db = prismaTx, now = new Date()): Promise<CachedBriefView> {
    const span = catchUpSpan(input.window, await membership(db, userId, input.workspaceId), now);
    const row: CachedOutput<StoredBrief> | null = await latestCache<StoredBrief>({
      feature: "CATCH_UP", userId, workspaceId: input.workspaceId, output: { path: ["catchUp", "window"], equals: span.key },
    }, db, now);
    if (!row) return { brief: null, newSince: 0 };
    const resolved = await resolveCitations(db, { userId, terms: aiTerms() }, row.output, row.sources, BRIEF_PATHS);
    if (!resolved.kept) return { brief: null, newSince: 0 };
    const { total: newSince } = await collectChanges(db, { viewer: { userId, terms: aiTerms() }, workspaceId: input.workspaceId, from: row.createdAt, to: now, countOnly: true });
    return { brief: briefView(resolved.output, resolved.sources, row, row.output.catchUp?.changeCount ?? resolved.sources.length), newSince };
  },

  // FR-21: make the brief, or reuse the one made from the same changes.
  // Fewer than 3 eligible changes: no brief and no model call.
  async brief(userId: string, input: CatchUpChangesInput, db: Db = prismaTx, now = new Date()): Promise<BriefResult> {
    const span = catchUpSpan(input.window, await membership(db, userId, input.workspaceId), now);
    const { changes } = await collectChanges(db, { viewer: { userId, terms: aiTerms() }, workspaceId: input.workspaceId, from: span.from, to: span.to });
    const picked = briefChanges(changes);
    // A request that is not ready goes on to runAi, which refuses it with
    // its state and logs it (FR-1, FR-7); only a ready one can be "too little".
    if (picked.length < BRIEF_MIN_CHANGES && (await aiState(db, userId, input.workspaceId, now)).state === "ready") {
      return { status: "too_little", changeCount: picked.length };
    }
    const sources = numberSources(picked.map((change) => toSource(change, input.workspaceId)));
    const result = await runAi<BriefOutput>({
      feature: "CATCH_UP", db, viewer: { userId }, workspaceId: input.workspaceId, schema: briefOutputSchema,
      system: BRIEF_SYSTEM, buildPrompt: (pack) => briefPrompt(WINDOW_WORDS[span.window], pack), sources,
      cacheKeyParts: [span.key], citedElements: BRIEF_PATHS, now,
    });
    if (result.status !== "ok") return { status: "not_found" };
    const output = modelOutput(result.output as StoredBrief);
    const meta: BriefMeta = { window: span.key, changeCount: sources.length };
    let row: { sourceHash: string; createdAt: Date; usageId: bigint | null } | null = null;
    if (result.cacheId) {
      row = result.cached
        ? await db.aiCache.findUnique({ where: { id: result.cacheId }, select: { sourceHash: true, createdAt: true, usageId: true } })
        // Remember the window, so cachedBrief finds this brief after new changes arrive.
        : await db.aiCache.update({
          where: { id: result.cacheId },
          data: { output: { ...output, catchUp: meta } as unknown as Prisma.InputJsonValue },
          select: { sourceHash: true, createdAt: true, usageId: true },
        });
    }
    // Only a newly made brief: a reused one already shows in the other tabs.
    if (!result.cached) emitLive({ k: "catchup.brief", w: input.workspaceId, u: userId, s: "p", by: userId });
    const brief = briefView(output, result.sources, { sourceHash: row?.sourceHash ?? "", createdAt: row?.createdAt ?? now, usageId: result.usageId }, (result.output as StoredBrief).catchUp?.changeCount ?? meta.changeCount);
    return { status: "ok", brief, cached: result.cached };
  },

  // FR-23: the window starts now on every device. lastActiveAt moves too, so
  // the next visit after a gap starts here rather than before it.
  async markCaughtUp(userId: string, workspaceId: string, db: Db = prismaTx, now = new Date()): Promise<{ catchUpFrom: string }> {
    const updated = await db.workspaceMember.updateMany({ where: fullMemberWhere(workspaceId, userId), data: { catchUpFrom: now, lastActiveAt: now } });
    if (!updated.count) throw new AppError("NOT_FOUND", WORKSPACE_NOT_FOUND);
    return { catchUpFrom: now.toISOString() };
  },
};
