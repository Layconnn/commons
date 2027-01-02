import type { SearchInput } from "@repo/validators/search";
import { TASK_KEY_PATTERN, type TaskStatusValue } from "@repo/validators/task";
import { Prisma } from "../../app/generated/prisma/client";

import { formatKey } from "../../lib/work/keys";
import { prisma } from "../db/prisma";

// Work branches of search (work FRD, FR-13, FR-30; TDD, APIs). search.service
// asks each builder for its UNION ALL branch when the type is wanted; a null
// branch searches nothing. A branch selects exactly the columns the other
// branches do, in order: type, id, workspace_id, workspace_name, title,
// snippet_source, status, author, discussion_id, conversation_id,
// conversation_kind, updated_at, rank; it reads the query from the q CTE
// (q.query) and joins the searcher's memberships (context.scope(alias)).

export type WorkSearchContext = {
  userId: string;
  input: SearchInput;
  // The searcher's full memberships (m) and their workspaces (w), joined for an alias.
  scope: (alias: string) => Prisma.Sql;
  // The input's workspace and "updated after" filters for an alias, as one
  // AND-joined condition.
  commonFilters: (alias: string, authorColumn: string) => Prisma.Sql;
  boost: number;
};

// Tasks by key (exact, including aliases), title (A) and description (B), as
// type "Task" with the key, status and a snippet. A key ("com-42", any case)
// matches its task in any of the searcher's workspaces whose prefix or old
// prefix it uses, ranked above every word match.
const KEY_RANK = 10;
const SNIPPET_SOURCE = 4_000;

export function taskSearchBranch(context: WorkSearchContext): Prisma.Sql | null {
  const query = context.input.query.trim();
  const key = TASK_KEY_PATTERN.test(query) ? { prefix: query.split("-")[0]!.toUpperCase(), number: Number(query.split("-")[1]) } : null;
  const keyMatch = key
    ? Prisma.sql`(t."number" = ${key.number} AND (w."taskPrefix" = ${key.prefix} OR ${key.prefix} = ANY(w."taskPrefixAliases")))`
    : Prisma.sql`FALSE`;
  return Prisma.sql`
    SELECT 'TASK'::text AS type, t."id", w."id" AS workspace_id, w."name" AS workspace_name, t."title" AS title,
      coalesce(nullif(left(t."description", ${SNIPPET_SOURCE}::int), ''), t."title") AS snippet_source,
      NULL::text AS status, t."createdByLabel" AS author, NULL::text AS discussion_id,
      NULL::text AS conversation_id, NULL::text AS conversation_kind, t."updatedAt" AS updated_at,
      (CASE WHEN ${keyMatch} THEN ${KEY_RANK}::float8 ELSE ts_rank_cd(t."searchVector", q.query, 32) END) * ${context.boost} AS rank
    FROM "Task" t CROSS JOIN q ${context.scope("t")}
    WHERE (t."searchVector" @@ q.query OR ${keyMatch}) AND ${context.commonFilters("t", "createdById")}`;
}

// The key and status a task result shows (FR-13), for one page of results.
export async function taskResultDetails(ids: string[]): Promise<Map<string, { key: string; status: TaskStatusValue }>> {
  if (!ids.length) return new Map();
  const rows = await prisma.task.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, status: true, workspace: { select: { taskPrefix: true } } } });
  return new Map(rows.map((row) => [row.id, { key: formatKey(row.workspace.taskPrefix ?? "TASK", row.number), status: row.status }]));
}

// Projects by name (A) and description (B), from the generated search
// vector (migration 20270102_work), in the searcher's workspaces only. The
// author filter means the project's creator.
export function projectSearchBranch(context: WorkSearchContext): Prisma.Sql | null {
  return Prisma.sql`
    SELECT 'PROJECT'::text AS type, pr."id", w."id" AS workspace_id, w."name" AS workspace_name, pr."name" AS title,
      coalesce(nullif(left(pr."description", 2000), ''), pr."name") AS snippet_source,
      NULL::text AS status, pr."createdByLabel" AS author, NULL::text AS discussion_id,
      NULL::text AS conversation_id, NULL::text AS conversation_kind, pr."updatedAt" AS updated_at,
      ts_rank_cd(pr."searchVector", q.query, 32) * ${context.boost}::float8 AS rank
    FROM "Project" pr CROSS JOIN q ${context.scope("pr")}
    WHERE pr."searchVector" @@ q.query AND ${context.commonFilters("pr", "createdById")}`;
}
