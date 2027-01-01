import { ACTION_VIAS, type AuditFilters } from "@repo/validators/enterprise";

import { Prisma } from "../../app/generated/prisma/client";
import { ACTIVITY_AREA, ADMIN_AREA_TO_LOG_AREA, AUDIT_ACTIONS, AUDIT_AREA } from "../../lib/enterprise/audit-labels";
import { AppError } from "../errors/app-error";

// The audit log's keys (H7 TDD, Audit log; FRD FR-27, FR-28): activity events
// and admin events as one list, newest first, by (createdAt, id). Each branch
// takes the filters and its own limit, so both read their (workspaceId,
// createdAt, id) index and stop early.

export type AuditPosition = { at: Date; id: string };
export type AuditKey = { source: "activity" | "admin"; id: string; createdAt: Date };

// A place in the list: "<milliseconds>.<id>". It names no row, so an event
// pruned since still marks its place.
export const encodePosition = ({ at, id }: AuditPosition) => `${at.getTime()}.${id}`;

export function decodePosition(value: string): AuditPosition {
  const match = /^(\d{1,15})\.([\w-]{0,64})$/.exec(value);
  if (!match) throw new AppError("BAD_REQUEST", "Invalid cursor.");
  return { at: new Date(Number(match[1])), id: match[2]! };
}

export type AuditRange = {
  // Entries older than this place (the next page).
  before?: AuditPosition;
  // Entries newer than this place (the new events count).
  after?: AuditPosition;
  // Nothing later than this moment (an export's fixed end).
  until?: Date;
};

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

// The values of a filter that a branch can hold: undefined means any, and an
// empty list means the branch has nothing to show.
function kindsFor(filters: AuditFilters, all: readonly string[], areaOf: (key: string) => string): string[] | undefined {
  if (!filters.area && !filters.actions?.length) return undefined;
  return all.filter((key) => (!filters.area || areaOf(key) === filters.area) && (!filters.actions?.length || filters.actions.includes(key)));
}

// "App" also covers events written before the column existed.
function viaSql(filters: AuditFilters): Prisma.Sql | null {
  const wanted = ACTION_VIAS.filter((via) => filters.via?.includes(via));
  if (!wanted.length) return null;
  const listed = Prisma.sql`e."via" = ANY(${wanted}::"ActionVia"[])`;
  return wanted.includes("APP") ? Prisma.sql`(${listed} OR e."via" IS NULL)` : listed;
}

function sharedConditions(workspaceId: string, filters: AuditFilters, range: AuditRange): Prisma.Sql[] {
  const conditions = [Prisma.sql`e."workspaceId" = ${workspaceId}`];
  if (range.before) conditions.push(Prisma.sql`(e."createdAt", e."id") < (${range.before.at}::timestamp, ${range.before.id})`);
  if (range.after) conditions.push(Prisma.sql`(e."createdAt", e."id") > (${range.after.at}::timestamp, ${range.after.id})`);
  if (range.until) conditions.push(Prisma.sql`e."createdAt" <= ${range.until}::timestamp`);
  if (filters.from) conditions.push(Prisma.sql`e."createdAt" >= ${filters.from}::timestamp`);
  if (filters.to) conditions.push(Prisma.sql`e."createdAt" <= ${filters.to}::timestamp`);
  if (filters.people?.length) conditions.push(Prisma.sql`e."actorUserId" = ANY(${filters.people}::text[])`);
  // People who are in the team now (FR-28).
  if (filters.teamId) conditions.push(Prisma.sql`e."actorUserId" IN (SELECT tm."userId" FROM "TeamMember" tm WHERE tm."workspaceId" = ${workspaceId} AND tm."teamId" = ${filters.teamId})`);
  const via = viaSql(filters);
  if (via) conditions.push(via);
  return conditions;
}

// The words an activity event's snapshot keeps, each followed by a space. It
// is written exactly as in the index "ActivityEvent_words_idx" (migration
// 20270107_audit_search): PostgreSQL uses that index only for this same
// expression. Searched words never end in a space, so the space after the last
// one matches nothing of its own.
const ACTIVITY_WORDS = Prisma.sql`(coalesce(e."summary"->>'title' || ' ', '') || coalesce(e."summary"->>'question' || ' ', '') || coalesce(e."summary"->>'name' || ' ', '') || coalesce(e."summary"->>'handle' || ' ', '') || coalesce(e."summary"->>'member' || ' ', '') || coalesce(e."summary"->>'key' || ' ', ''))`;

// The ways an activity event matches an item: by id, by the words its snapshot
// keeps, and for a reply or a question by its discussion's title. A page that
// is private now is found by id only, as its title is not shown.
function activityItemWays(workspaceId: string, item: string): Prisma.Sql[] {
  const like = `%${escapeLike(item)}%`;
  return [
    // Every type, so that the (subjectType, subjectId) index finds the id.
    Prisma.sql`(e."subjectType" = ANY(enum_range(NULL::"ActivitySubjectType")) AND e."subjectId" = ${item})`,
    Prisma.sql`(
      ${ACTIVITY_WORDS} ILIKE ${like}
      AND NOT (e."subjectType" = 'PAGE' AND EXISTS (SELECT 1 FROM "Page" p WHERE p."id" = e."subjectId" AND p."access" = 'PRIVATE'))
    )`,
    Prisma.sql`(
      e."subjectType" IN ('COMMENT', 'QUESTION')
      AND e."summary"->>'discussionId' IN (SELECT d."id" FROM "Discussion" d WHERE d."workspaceId" = ${workspaceId} AND d."title" ILIKE ${like})
    )`,
  ];
}

const adminItemWays = (item: string): Prisma.Sql[] => [
  Prisma.sql`e."targetId" = ${item}`,
  Prisma.sql`e."targetLabel" ILIKE ${`%${escapeLike(item)}%`}`,
];

// One branch's newest `limit` keys. Each way to match an item is its own query
// under the same conditions, as one OR over them would read every entry (#505);
// UNION lists an entry that matches in two ways once. The newest `limit` of
// each way hold the newest `limit` of them all.
function branch(source: AuditKey["source"], table: Prisma.Sql, conditions: Prisma.Sql[], ways: Prisma.Sql[] | null, limit: number): Prisma.Sql {
  const newest = (where: Prisma.Sql[]) => Prisma.sql`(SELECT ${source}::text AS "source", e."id", e."createdAt" FROM ${table} e WHERE ${Prisma.join(where, " AND ")} ORDER BY e."createdAt" DESC, e."id" DESC LIMIT ${limit})`;
  if (!ways) return newest(conditions);
  return Prisma.sql`(SELECT * FROM (${Prisma.join(ways.map((way) => newest([...conditions, way])), " UNION ")}) matches ORDER BY "createdAt" DESC, "id" DESC LIMIT ${limit})`;
}

function branches(workspaceId: string, filters: AuditFilters, range: AuditRange, limit: number): Prisma.Sql[] {
  const shared = sharedConditions(workspaceId, filters, range);
  const item = filters.item?.trim();
  const queries: Prisma.Sql[] = [];

  const kinds = kindsFor(filters, Object.keys(ACTIVITY_AREA), (kind) => ACTIVITY_AREA[kind]!);
  if (!kinds || kinds.length) {
    const conditions = [...shared];
    if (kinds) conditions.push(Prisma.sql`e."kind" = ANY(${kinds}::"ActivityKind"[])`);
    queries.push(branch("activity", Prisma.sql`"ActivityEvent"`, conditions, item ? activityItemWays(workspaceId, item) : null, limit));
  }

  const actions = kindsFor(filters, AUDIT_ACTIONS, (action) => ADMIN_AREA_TO_LOG_AREA[AUDIT_AREA[action as keyof typeof AUDIT_AREA]]);
  if (!actions || actions.length) {
    const conditions = [...shared];
    if (actions) conditions.push(Prisma.sql`e."action" = ANY(${actions}::"AuditAction"[])`);
    queries.push(branch("admin", Prisma.sql`"AuditEvent"`, conditions, item ? adminItemWays(item) : null, limit));
  }
  return queries;
}

type Db = Prisma.TransactionClient;

export async function auditKeys(db: Db, workspaceId: string, filters: AuditFilters, range: AuditRange, limit: number): Promise<AuditKey[]> {
  const queries = branches(workspaceId, filters, range, limit);
  if (!queries.length) return [];
  return db.$queryRaw<AuditKey[]>`SELECT * FROM (${Prisma.join(queries, " UNION ALL ")}) entries ORDER BY "createdAt" DESC, "id" DESC LIMIT ${limit}`;
}

// How many entries match, counted no further than `limit`.
export async function countAudit(db: Db, workspaceId: string, filters: AuditFilters, range: AuditRange, limit: number): Promise<number> {
  const queries = branches(workspaceId, filters, range, limit);
  if (!queries.length) return 0;
  const [row] = await db.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS "count" FROM (${Prisma.join(queries, " UNION ALL ")}) entries`;
  return Math.min(row?.count ?? 0, limit);
}
