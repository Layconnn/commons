import type {
  AuditEntry, AuditExportFormat, AuditExportResult, AuditFilterOptions, AuditFilters, AuditLogAreaKey, AuditNewCount, AuditPage, ExportView,
} from "@repo/validators/enterprise";

import type { Prisma } from "../../app/generated/prisma/client";
import { activitySentence } from "../../lib/activity/sentence";
import { auditFileRows, auditFileStart, type AuditExportEntry } from "../../lib/enterprise/audit-csv";
import { ACTIVITY_AREA, ADMIN_AREA_TO_LOG_AREA, AUDIT_ACTIONS, AUDIT_AREA, AUDIT_LOG_AREAS, auditSentence } from "../../lib/enterprise/audit-labels";
import { adminEventHref } from "../../lib/enterprise/audit-links";
import { authorityFromSummary } from "../../lib/enterprise/authority";
import { AUDIT_BACKGROUND_EXPORT_MAX, AUDIT_DIRECT_EXPORT_MAX, AUDIT_PAGE_SIZE, EXPORT_PAGE_SIZE } from "../../lib/enterprise/limits";
import { prisma, prismaTx } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { effectiveCapabilities } from "../enterprise/capabilities";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { organizationPages } from "../permissions/capability-set";
import { activityActorLabel, activityItems, activityRowSelect } from "../services/activity.service";
import { configuredStorage } from "../services/files/storage";
import type { Client } from "../services/session.service";
import { requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { auditKeys, countAudit, decodePosition, encodePosition, type AuditKey, type AuditPosition } from "./audit-query";
import { signAuditExport } from "./export-token";

// The audit log (H7 TDD, Audit log; FRD FR-27 to FR-31): what members did
// (ActivityEvent) and what admins changed (AuditEvent), as one timeline for
// people with VIEW_AUDIT_LOG. It only reads; the one thing it writes is the
// record of its own exports. Admin events are never edited, and only the
// sweep removes them, after the workspace's audit retention.

type Context = { requestId: string; client?: (Pick<Client, "device"> & { ip: string | null }) | null };

const NEW_COUNT_MAX = 100;
const FILTER_PEOPLE_MAX = 2_000;
const EXPORTS_SHOWN = 5;
const NO_STORAGE = "An export this large needs file storage, which isn't set up on this server. Narrow the filters to 10,000 entries or fewer.";

const requireAudit = (workspaceId: string, userId: string, requestId: string) =>
  requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.VIEW_AUDIT_LOG, requestId);

const plainObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

const emailDomain = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

// The people of a page as they are now: role, active teams and, for guests,
// where they are from (FR-23, FR-27).
async function actorsNow(workspaceId: string, userIds: readonly string[]) {
  if (!userIds.length) return new Map<string, { role: string; guest: boolean; emailDomain: string | null; avatarKey: string | null; teams: { id: string; handle: string }[] }>();
  const [members, teams] = await Promise.all([
    // membership: guest-aware (admins see that an actor is a guest)
    prisma.workspaceMember.findMany({ where: { workspaceId, userId: { in: [...userIds] } }, select: { userId: true, role: true, user: { select: { email: true, avatarKey: true } } } }),
    prisma.teamMember.findMany({
      where: { workspaceId, userId: { in: [...userIds] }, team: { archivedAt: null } },
      select: { userId: true, team: { select: { id: true, handle: true } } },
      orderBy: { team: { handle: "asc" } },
    }),
  ]);
  return new Map(members.map((member) => [member.userId, {
    role: member.role,
    guest: member.role === "GUEST",
    emailDomain: member.role === "GUEST" ? emailDomain(member.user.email) : null,
    avatarKey: member.user.avatarKey,
    teams: teams.filter((row) => row.userId === member.userId).map((row) => row.team),
  }]));
}

const auditRowSelect = {
  id: true, createdAt: true, actorUserId: true, actorLabel: true, actorRole: true, via: true, viaLabel: true,
  action: true, area: true, targetType: true, targetId: true, targetLabel: true, details: true, ip: true, device: true,
} satisfies Prisma.AuditEventSelect;

// Keys to full entries, in the same order. openPages: the Organization pages
// the reader may open, so links never lead to a refusal.
async function readEntries(workspaceId: string, keys: readonly AuditKey[], openPages: readonly string[]): Promise<AuditExportEntry[]> {
  const idsOf = (source: AuditKey["source"]) => keys.filter((key) => key.source === source).map((key) => key.id);
  const [activityRows, adminRows] = await Promise.all([
    idsOf("activity").length ? prisma.activityEvent.findMany({ where: { workspaceId, id: { in: idsOf("activity") } }, select: activityRowSelect }) : [],
    idsOf("admin").length ? prisma.auditEvent.findMany({ where: { workspaceId, id: { in: idsOf("admin") } }, select: auditRowSelect }) : [],
  ]);
  const actorIds = [...new Set([...activityRows, ...adminRows].flatMap((row) => (row.actorUserId ? [row.actorUserId] : [])))];
  const [items, actors] = await Promise.all([activityItems(workspaceId, activityRows), actorsNow(workspaceId, actorIds)]);

  const actorOf = (id: string | null, label: string, role: string | null): AuditEntry["actor"] => {
    const now = id ? actors.get(id) : undefined;
    return { id, label, role, roleNow: now?.role ?? null, teams: now?.teams ?? [], guest: role ? role === "GUEST" : now?.guest ?? false, emailDomain: now?.emailDomain ?? null, avatarKey: now?.avatarKey ?? null };
  };

  const entries = new Map<string, AuditExportEntry>();
  for (const item of items) {
    const sentence = activitySentence(item, workspaceId);
    const authority = authorityFromSummary(item.summary);
    const member = typeof item.summary?.member === "string" ? item.summary.member : null;
    entries.set(`activity:${item.id}`, {
      id: item.id,
      source: "activity",
      at: item.createdAt,
      actor: actorOf(item.actor.id, item.actor.label, null),
      via: { kind: item.via?.kind ?? "APP", label: item.via?.label ?? null },
      area: ACTIVITY_AREA[item.kind] ?? "members",
      action: item.kind,
      sentence: [sentence.lead, sentence.subject?.label, sentence.tail, authority && `(${authority})`].filter(Boolean).join(" "),
      target: { type: item.subjectType, id: item.subjectId, label: sentence.subject?.label || member, href: sentence.subject?.href ?? null },
      values: item.summary,
    });
  }
  for (const row of adminRows) {
    const values = plainObject(row.details);
    entries.set(`admin:${row.id}`, {
      id: row.id,
      source: "admin",
      at: row.createdAt,
      actor: actorOf(row.actorUserId, row.actorLabel, row.actorRole),
      via: { kind: row.via, label: row.viaLabel },
      area: ADMIN_AREA_TO_LOG_AREA[row.area],
      action: row.action,
      sentence: auditSentence(row.action, { label: row.targetLabel }, values),
      target: { type: row.targetType, id: row.targetId, label: row.targetLabel, href: adminEventHref(workspaceId, row.action, openPages) },
      details: { values, ip: row.ip, device: row.device },
      values,
    });
  }
  // A row pruned between the two reads is left out.
  return keys.flatMap((key) => entries.get(`${key.source}:${key.id}`) ?? []);
}

const positionOf = (key: AuditKey): AuditPosition => ({ at: key.createdAt, id: key.id });

// Filters as they are stored: in the admin event and on a queued export.
const filtersJson = (filters: AuditFilters) => JSON.parse(JSON.stringify(filters)) as Prisma.InputJsonObject;

// What a queued AUDIT export holds in WorkspaceExport.filters; the sweep
// builds its file with auditFile.
export type StoredAuditExport = { filters: AuditFilters; format: AuditExportFormat; until: string };

// The file, a page at a time, newest first. Callers check access first.
export async function* auditFile(
  workspaceId: string,
  { filters, format, until, max = AUDIT_BACKGROUND_EXPORT_MAX }: { filters: AuditFilters; format: AuditExportFormat; until: Date; max?: number },
): AsyncGenerator<string> {
  yield auditFileStart(format);
  let before: AuditPosition | undefined;
  for (let left = max; left > 0;) {
    const keys = await auditKeys(prismaTx, workspaceId, filters, { before, until }, Math.min(EXPORT_PAGE_SIZE, left));
    if (!keys.length) return;
    yield auditFileRows(format, await readEntries(workspaceId, keys, []));
    if (keys.length < EXPORT_PAGE_SIZE) return;
    left -= keys.length;
    before = positionOf(keys[keys.length - 1]!);
  }
}

export const auditService = {
  // FR-27, FR-28: a page of 50.
  async list(userId: string, input: { workspaceId: string; filters: AuditFilters; cursor?: string }, context: Context): Promise<AuditPage> {
    await requireAudit(input.workspaceId, userId, context.requestId);
    const before = input.cursor ? decodePosition(input.cursor) : undefined;
    const now = new Date();
    const [keys, effective] = await Promise.all([
      auditKeys(prismaTx, input.workspaceId, input.filters, { before }, AUDIT_PAGE_SIZE + 1),
      effectiveCapabilities(input.workspaceId, userId),
    ]);
    const page = keys.slice(0, AUDIT_PAGE_SIZE);
    const rows = await readEntries(input.workspaceId, page, effective ? organizationPages(effective) : []);
    return {
      entries: rows.map((row) => { const { values, ...entry } = row; void values; return { ...entry, at: new Date(row.at) }; }),
      nextCursor: keys.length > AUDIT_PAGE_SIZE ? encodePosition(positionOf(page[page.length - 1]!)) : null,
      head: encodePosition(page[0] ? positionOf(page[0]) : { at: now, id: "" }),
    };
  },

  // FR-31: entries written since the page was read.
  async newCount(userId: string, input: { workspaceId: string; filters: AuditFilters; since: string }, context: Context): Promise<AuditNewCount> {
    await requireAudit(input.workspaceId, userId, context.requestId);
    return { count: await countAudit(prismaTx, input.workspaceId, input.filters, { after: decodePosition(input.since) }, NEW_COUNT_MAX) };
  },

  async filterOptions(userId: string, input: { workspaceId: string }, context: Context): Promise<AuditFilterOptions> {
    await requireAudit(input.workspaceId, userId, context.requestId);
    const { workspaceId } = input;
    const [members, actors, teams] = await Promise.all([
      // membership: guest-aware (guests act too, and are named as guests)
      prisma.workspaceMember.findMany({ where: { workspaceId }, select: { userId: true, role: true, user: { select: { name: true, username: true } } }, take: FILTER_PEOPLE_MAX }),
      // People who left still have entries.
      prisma.user.findMany({
        where: {
          // membership: guest-aware (neither a member nor a guest any more)
          memberships: { none: { workspaceId } },
          OR: [{ activityEvents: { some: { workspaceId } } }, { auditEvents: { some: { workspaceId } } }],
        },
        select: { id: true, name: true, username: true },
        take: FILTER_PEOPLE_MAX,
      }),
      prisma.team.findMany({ where: { workspaceId, archivedAt: null }, select: { id: true, handle: true, name: true }, orderBy: { handle: "asc" } }),
    ]);
    const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
    const actions = Object.fromEntries(AUDIT_LOG_AREAS.map(({ key }) => [key, [] as string[]])) as Record<AuditLogAreaKey, string[]>;
    for (const [kind, area] of Object.entries(ACTIVITY_AREA)) actions[area].push(kind);
    for (const action of AUDIT_ACTIONS) actions[ADMIN_AREA_TO_LOG_AREA[AUDIT_AREA[action]]].push(action);
    return {
      people: [
        ...members.map((member) => ({ id: member.userId, label: activityActorLabel(member.user), status: member.role === "GUEST" ? "guest" as const : "member" as const })).sort(byLabel),
        ...actors.map((actor) => ({ id: actor.id, label: activityActorLabel(actor), status: "left" as const })).sort(byLabel),
      ],
      teams,
      actions,
    };
  },

  // FR-29: a download for up to 10,000 entries, a background export up to
  // 200,000. Each writes AUDIT_EXPORTED with its filters, and holds entries
  // up to this moment, so it never lists itself.
  async export(userId: string, input: { workspaceId: string; filters: AuditFilters; format: AuditExportFormat }, context: Context): Promise<AuditExportResult> {
    const { workspaceId, filters, format } = input;
    await requireAudit(workspaceId, userId, context.requestId);
    const until = new Date();
    const rows = await countAudit(prismaTx, workspaceId, filters, { until }, AUDIT_BACKGROUND_EXPORT_MAX + 1);
    if (rows > AUDIT_BACKGROUND_EXPORT_MAX) throw new AppError("BAD_REQUEST", "An export holds up to 200,000 entries. Narrow the filters, for example to fewer days.");
    const large = rows > AUDIT_DIRECT_EXPORT_MAX;
    if (large && !configuredStorage()) throw new AppError("BAD_REQUEST", NO_STORAGE);

    const exportId = await prisma.$transaction(async (tx) => {
      let id: string | null = null;
      if (large) {
        // One at a time per workspace: the sweep builds them one after another.
        await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;
        const running = await tx.workspaceExport.count({ where: { workspaceId, kind: "AUDIT", status: { in: ["QUEUED", "BUILDING"] } } });
        if (running) throw new AppError("CONFLICT", "An audit log export is already being prepared. Try again when it's ready.");
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
        const stored = { filters: filtersJson(filters), format, until: until.toISOString() };
        ({ id } = await tx.workspaceExport.create({ data: { workspaceId, kind: "AUDIT", filters: stored, requestedById: userId, requestedByLabel: activityActorLabel(user) }, select: { id: true } }));
      }
      await recordAudit(tx, {
        workspaceId,
        actor: { type: "USER", userId },
        action: "AUDIT_EXPORTED",
        target: { type: "EXPORT", id, label: "Audit log" },
        details: { filters: filtersJson(filters), format, entries: rows },
        client: context.client,
      });
      return id;
    });
    if (exportId) {
      emitLive({ k: "data.changed", w: workspaceId, by: userId });
      return { exportId };
    }
    const query = new URLSearchParams({ t: signAuditExport({ userId, workspaceId, filters, format, until }) });
    return { download: { url: `/api/workspaces/${workspaceId}/audit?${query}`, rows } };
  },

  // The background exports of the audit log, newest first, for the page.
  async exports(userId: string, input: { workspaceId: string }, context: Context): Promise<ExportView[]> {
    await requireAudit(input.workspaceId, userId, context.requestId);
    const rows = await prisma.workspaceExport.findMany({
      where: { workspaceId: input.workspaceId, kind: "AUDIT", status: { not: "EXPIRED" } },
      orderBy: { createdAt: "desc" },
      take: EXPORTS_SHOWN,
    });
    return rows.map((row) => ({
      id: row.id, kind: row.kind, status: row.status, requestedBy: { id: row.requestedById, label: row.requestedByLabel },
      sizeBytes: row.sizeBytes, error: row.error, createdAt: row.createdAt, completedAt: row.completedAt, expiresAt: row.expiresAt,
    }));
  },
};
