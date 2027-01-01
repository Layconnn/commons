-- SCIM (Enterprise FRD, FR-67): the notification a person with an existing
-- account gets when their organization adds them to a workspace. Additive: one
-- enum value, not used in this transaction (PostgreSQL refuses a new value in
-- the transaction that adds it), and no table is locked.
ALTER TYPE "NotificationType" ADD VALUE 'WORKSPACE_ADDED';
