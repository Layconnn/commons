import type { z } from "zod";

import type { restAuditEntry, restAuditQuery } from "@repo/validators/enterprise";

import { activitySentence } from "../../lib/activity/sentence";
import { ACTIVITY_AREA, ADMIN_AREA_TO_LOG_AREA } from "../../lib/enterprise/audit-labels";
import { auditKeys, decodePosition, encodePosition } from "../audit/audit-query";
import { prisma, prismaTx } from "../db/prisma";
import { activityItems, activityRowSelect } from "../services/activity.service";
import { decodeCursor, encodeCursor, type Page } from "./paging";

// The audit log for workspace tokens with audit:read (H7 TDD, API; FRD FR-35,
// with FR-28's filters). It finds entries with the audit page's own query, so
// both show the same timeline; the page's service itself checks a person,
// which a workspace token has none of. Titles are as the page shows them
// (activityItems keeps private pages nameless). IP addresses, devices and
// details stay in the app.

type Entry = z.infer<typeof restAuditEntry>;

const POSITION = /^\d{1,15}\.[\w-]{1,64}$/;

// A team by its id or its handle; an unknown one matches nobody.
async function teamIdOf(workspaceId: string, team: string): Promise<string> {
  const row = await prisma.team.findFirst({ where: { workspaceId, OR: [{ id: team }, { handle: team }] }, select: { id: true } });
  return row?.id ?? "none";
}

export async function listAudit(workspaceId: string, { limit, cursor, team, ...filters }: z.infer<typeof restAuditQuery>): Promise<Page<Entry>> {
  const found = await auditKeys(
    prismaTx, workspaceId,
    { ...filters, from: filters.from ? new Date(filters.from) : undefined, to: filters.to ? new Date(filters.to) : undefined, teamId: team ? await teamIdOf(workspaceId, team) : undefined },
    { before: cursor ? decodePosition(decodeCursor(cursor, POSITION)) : undefined },
    limit + 1,
  );
  const keys = found.slice(0, limit);
  const last = keys[keys.length - 1];
  const idsOf = (source: "activity" | "admin") => keys.filter((key) => key.source === source).map((key) => key.id);
  const [activityRows, adminRows] = await Promise.all([
    prisma.activityEvent.findMany({ where: { workspaceId, id: { in: idsOf("activity") } }, select: activityRowSelect }),
    prisma.auditEvent.findMany({
      where: { workspaceId, id: { in: idsOf("admin") } },
      select: { id: true, createdAt: true, actorUserId: true, actorLabel: true, actorRole: true, via: true, viaLabel: true, action: true, area: true, targetType: true, targetId: true, targetLabel: true },
    }),
  ]);
  const entries = new Map<string, Entry>();
  for (const item of await activityItems(workspaceId, activityRows)) {
    const member = item.summary?.member;
    entries.set(`activity:${item.id}`, {
      id: item.id, source: "activity", at: item.createdAt.toISOString(),
      actor: { id: item.actor.id, label: item.actor.label, role: null },
      via: { kind: item.via?.kind ?? "APP", label: item.via?.label ?? null },
      area: ACTIVITY_AREA[item.kind] ?? "members", action: item.kind,
      target: { type: item.subjectType, id: item.subjectId, label: activitySentence(item, workspaceId).subject?.label || (typeof member === "string" ? member : null) },
    });
  }
  for (const row of adminRows) {
    entries.set(`admin:${row.id}`, {
      id: row.id, source: "admin", at: row.createdAt.toISOString(),
      actor: { id: row.actorUserId, label: row.actorLabel, role: row.actorRole },
      via: { kind: row.via ?? "APP", label: row.viaLabel },
      area: ADMIN_AREA_TO_LOG_AREA[row.area], action: row.action,
      target: { type: row.targetType, id: row.targetId, label: row.targetLabel },
    });
  }
  return {
    // A row pruned between the two reads is left out.
    data: keys.flatMap((key) => entries.get(`${key.source}:${key.id}`) ?? []),
    nextCursor: found.length > limit && last ? encodeCursor(encodePosition({ at: last.createdAt, id: last.id })) : null,
  };
}
