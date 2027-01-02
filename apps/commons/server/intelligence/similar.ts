import type { SimilarDecision } from "@repo/validators/intelligence";
import { Prisma } from "../../app/generated/prisma/client";

import { buildAnswerTsQuery } from "../ai/retrieve";
import { sourceHref } from "../ai/sources";

// Similar decisions (H6 TDD, Features, row 6; FRD FR-36, FR-42, NFR-4). One
// indexed query over Decision.searchVector with the answer query (any
// important word may match), decided ×1.3 and superseded ×0.5. No AI: it
// backs the form's Similar decisions, the record without AI, and the
// candidate step of a check (top 8 plus linked decisions).
//
// Callers check membership first: decisions are visible to every member of
// their workspace, so nothing here filters by reader.

type Db = Prisma.TransactionClient;

const DECIDED_BOOST = 1.3;
const SUPERSEDED_BOOST = 0.5;

// The form shows three; a check reads eight (FR-36, FR-37).
export const SIMILAR_SHOWN = 3;
export const CHECK_CANDIDATES = 8;

export type SimilarRow = SimilarDecision & { version: number; rank: number };

type Row = {
  id: string;
  workspace_id: string;
  number: number | null;
  question: string;
  status: SimilarDecision["status"];
  decided_at: Date | null;
  version: number;
  rank: number;
};

export type SimilarOptions = {
  workspaceId: string;
  question: string;
  outcome?: string | null;
  rationale?: string | null;
  // The decision being edited or checked.
  excludeId?: string | null;
  limit?: number;
};

// The question's words first, so they win the 12-term budget of the query.
export function similarQuery(options: Pick<SimilarOptions, "question" | "outcome" | "rationale">): string | null {
  return buildAnswerTsQuery([options.question, options.outcome ?? "", options.rationale ?? ""].join(" "));
}

export function toSimilarDecision(row: Pick<Row, "id" | "workspace_id" | "number" | "question" | "status" | "decided_at">): SimilarDecision {
  return {
    id: row.id,
    number: row.number,
    question: row.question,
    status: row.status,
    decidedAt: row.decided_at ? row.decided_at.toISOString() : null,
    href: sourceHref("decision", { workspaceId: row.workspace_id, id: row.id }),
  };
}

export async function similarDecisions(db: Db, options: SimilarOptions): Promise<SimilarRow[]> {
  const tsquery = similarQuery(options);
  if (!tsquery) return [];
  const limit = Math.max(1, Math.min(options.limit ?? SIMILAR_SHOWN, 20));
  const exclude = options.excludeId ? Prisma.sql`AND d."id" <> ${options.excludeId}` : Prisma.empty;
  const rows = await db.$queryRaw<Row[]>`
    WITH q AS (SELECT to_tsquery('simple', ${tsquery}) AS query)
    SELECT d."id", d."workspaceId" AS workspace_id, d."number", d."question", d."status"::text AS status, d."decidedAt" AS decided_at, d."version",
      (ts_rank_cd(d."searchVector", q.query, 32)
        * CASE d."status" WHEN 'DECIDED' THEN ${DECIDED_BOOST}::float8 WHEN 'SUPERSEDED' THEN ${SUPERSEDED_BOOST}::float8 ELSE 1.0::float8 END)::float8 AS rank
    FROM "Decision" d CROSS JOIN q
    WHERE d."workspaceId" = ${options.workspaceId} AND d."deletedAt" IS NULL AND d."searchVector" @@ q.query ${exclude}
    ORDER BY rank DESC, d."updatedAt" DESC, d."id" DESC
    LIMIT ${limit}
  `;
  return rows.map((row) => ({ ...toSimilarDecision(row), version: row.version, rank: Number(row.rank) }));
}
