import type { SearchInput } from "@repo/validators/search";
import type { Prisma } from "../../app/generated/prisma/client";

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

// Projects by name (A) and description (B).
//
// Cross-row stub (row 1): row 5 replaces the body. Until then projects are not searched.
export function projectSearchBranch(context: WorkSearchContext): Prisma.Sql | null {
  void context;
  return null;
}
