import type { SearchInput } from "@repo/validators/search";
import { Prisma } from "../../app/generated/prisma/client";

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
  // JOIN "WorkspaceMember" m ... JOIN "Workspace" w ... for an alias.
  scope: (alias: string) => Prisma.Sql;
  // The input's workspace and "updated after" filters for an alias, as one
  // AND-joined condition.
  commonFilters: (alias: string, authorColumn: string) => Prisma.Sql;
  boost: number;
};

// Tasks by key (exact, including aliases), title (A) and description (B), as
// type "Task" with the key, status and a snippet.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then tasks are not searched.
export function taskSearchBranch(context: WorkSearchContext): Prisma.Sql | null {
  void context;
  return null;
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
