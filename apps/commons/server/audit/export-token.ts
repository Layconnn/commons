import { createHmac, timingSafeEqual } from "node:crypto";

import { AUDIT_EXPORT_FORMATS, auditFiltersSchema, type AuditFilters } from "@repo/validators/enterprise";
import { z } from "zod";

import { env } from "../env";

// What an audit log download may read (H7 TDD, Audit log): the person, the
// workspace, the filters and the last moment to include, signed for a few
// minutes. The route still checks the session and VIEW_AUDIT_LOG; the
// signature ties every download to the AUDIT_EXPORTED event written for it.

export const EXPORT_TOKEN_SECONDS = 5 * 60;
const LABEL = "commons:audit-export:v1";

const payloadSchema = z.object({
  userId: z.string(),
  workspaceId: z.string(),
  filters: auditFiltersSchema,
  format: z.enum(AUDIT_EXPORT_FORMATS),
  until: z.coerce.date(),
  expiresAt: z.number(),
});
export type AuditExportGrant = { userId: string; workspaceId: string; filters: AuditFilters; format: (typeof AUDIT_EXPORT_FORMATS)[number]; until: Date };

const sign = (payload: string) => createHmac("sha256", env.JWT_SECRET).update(`${LABEL}.${payload}`).digest("base64url");

export function signAuditExport(grant: AuditExportGrant, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...grant, expiresAt: now + EXPORT_TOKEN_SECONDS * 1000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

// Null when it was changed, is malformed or has expired.
export function readAuditExport(token: string, now = Date.now()): AuditExportGrant | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { expiresAt, ...grant } = payloadSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    return expiresAt > now ? grant : null;
  } catch {
    return null;
  }
}
