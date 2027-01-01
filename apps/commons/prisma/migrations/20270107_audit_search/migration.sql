-- The audit log's word filter (#505): trigram indexes, so that it no longer
-- reads every entry of the workspace. Additive only: no column or row changes.
--
-- Building an index blocks writes to its table, not reads, until the migration
-- commits. The two tables are indexed in two migrations, so neither waits for
-- the other's lock: some actions write to both in one transaction, and holding
-- one lock while waiting for the other could deadlock with them.
--
-- pg_trgm comes with PostgreSQL and is a trusted extension: the database's
-- owner can add it without being a superuser.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Prisma cannot express an index on an expression, so it is not in
-- schema.prisma; a comment on ActivityEvent names it. The expression must stay
-- the same as ACTIVITY_WORDS in server/audit/audit-query.ts.
CREATE INDEX "ActivityEvent_words_idx" ON "ActivityEvent" USING GIN ((coalesce("summary"->>'title' || ' ', '') || coalesce("summary"->>'question' || ' ', '') || coalesce("summary"->>'name' || ' ', '') || coalesce("summary"->>'handle' || ' ', '') || coalesce("summary"->>'member' || ' ', '') || coalesce("summary"->>'key' || ' ', '')) gin_trgm_ops);
