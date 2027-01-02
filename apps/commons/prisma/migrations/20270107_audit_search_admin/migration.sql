-- The second half of 20270107_audit_search, which explains why it is apart and
-- adds the pg_trgm extension this index needs.

-- CreateIndex
CREATE INDEX "AuditEvent_targetLabel_idx" ON "AuditEvent" USING GIN ("targetLabel" gin_trgm_ops);
