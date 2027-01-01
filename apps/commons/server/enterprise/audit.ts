import type { AuditActorType, Prisma, WorkspaceRole } from "../../app/generated/prisma/client";
import { AUDIT_AREA, type AuditActionKey } from "../../lib/enterprise/audit-labels";
import { emitLive } from "../live/publish";
import type { Client } from "../services/session.service";
import { currentVia } from "./actor-context";

// The admin audit writer (H7 TDD, Foundation; FRD FR-4, NFR-3, NFR-14).
// recordAudit writes one AuditEvent in the caller's transaction, so the
// change and its admin event commit or roll back together. It resolves the
// actor's label and role when missing, takes `via` from the actor context,
// the area from AUDIT_AREA, IP and device from the request's client, strips
// every key named like a secret from details, and announces audit.appended
// to the workspace after the request succeeds. Admin events never appear in
// the member-visible activity feed.

type Db = Prisma.TransactionClient;

export type AuditActor =
  | { type: Exclude<AuditActorType, "SYSTEM">; userId?: string | null; label?: string | null; role?: WorkspaceRole | null }
  | "system";

export type AuditTarget = { type: string; id?: string | null; label?: string | null };

export type RecordAuditInput = {
  workspaceId: string;
  actor: AuditActor;
  action: AuditActionKey;
  target: AuditTarget;
  // Changed values; never secrets or bodies.
  details?: Record<string, unknown> | null;
  // The request's client (clientOf) and address, when there is a request.
  client?: (Partial<Pick<Client, "device">> & { ip?: string | null }) | null;
};

// Keys dropped from details wherever they appear (FR-4, NFR-3): any key that
// is or ends with one of these words ("clientSecret", "accessToken", "code"),
// while labels such as "tokenName" stay.
const SECRET_WORDS = ["secret", "token", "password", "passcode", "code", "credential", "credentials", "authorization", "cookie", "privatekey"];
const isSecretKey = (key: string) => {
  const lower = key.toLowerCase();
  return SECRET_WORDS.some((word) => lower === word || lower.endsWith(word));
};
const MAX_STRING = 500;

export function stripSecrets(value: unknown, depth = 0): unknown {
  if (depth > 5) return null;
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING - 1)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 100).map((entry) => stripSecrets(entry, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !isSecretKey(key))
        .map(([key, entry]) => [key, stripSecrets(entry, depth + 1)]),
    );
  }
  return value ?? null;
}

const FORMER = "Former member";

async function resolveActor(db: Db, workspaceId: string, actor: AuditActor) {
  if (actor === "system") return { actorType: "SYSTEM" as const, actorUserId: null, actorLabel: "Commons", actorRole: null };
  let label = actor.label ?? null;
  let role = actor.role ?? null;
  if (actor.userId && (!label || !role)) {
    const [user, member] = await Promise.all([
      label ? null : db.user.findUnique({ where: { id: actor.userId }, select: { name: true, username: true } }),
      // membership: guest-aware (the role at the time, a guest's included)
      role ? null : db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: actor.userId } }, select: { role: true } }),
    ]);
    label ??= user ? user.name?.trim() || user.username : FORMER;
    role ??= member?.role ?? null;
  }
  return { actorType: actor.type, actorUserId: actor.userId ?? null, actorLabel: label ?? (actor.type === "SCIM" ? "SCIM" : FORMER), actorRole: role };
}

export async function recordAudit(db: Db, input: RecordAuditInput): Promise<{ id: string }> {
  const actor = await resolveActor(db, input.workspaceId, input.actor);
  const via = currentVia();
  const details = input.details ? (stripSecrets(input.details) as Prisma.InputJsonValue) : undefined;
  const created = await db.auditEvent.create({
    data: {
      workspaceId: input.workspaceId,
      ...actor,
      via: via.via,
      viaRef: via.viaRef,
      viaLabel: via.viaLabel,
      area: AUDIT_AREA[input.action],
      action: input.action,
      targetType: input.target.type,
      targetId: input.target.id ?? null,
      targetLabel: input.target.label ?? null,
      ...(details !== undefined ? { details } : {}),
      ip: input.client?.ip ?? null,
      device: input.client?.device ?? null,
    },
    select: { id: true },
  });
  // Ids only; the audit log turns it into a "new events" count (FR-31).
  emitLive({ k: "audit.appended", w: input.workspaceId });
  return created;
}
