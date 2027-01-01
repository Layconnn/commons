import { randomBytes, timingSafeEqual } from "node:crypto";
import { Resolver } from "node:dns/promises";

import type { DomainView } from "@repo/validators/enterprise";

import { Prisma, type WorkspaceDomain } from "../../app/generated/prisma/client";
import { DNS_TIMEOUT_MS, DOMAINS_PER_WORKSPACE, DOMAIN_CHECK_DAYS } from "../../lib/enterprise/limits";
import { PUBLIC_EMAIL_DOMAINS } from "../../lib/enterprise/public-email-domains";
import { prisma } from "../db/prisma";
import { recordAudit, type AuditActor } from "../enterprise/audit";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { endSessionsWithoutSso } from "./enforcement";
import { lockForOwner, type SsoContext } from "./owner";

// Domains a workspace proves through DNS (H7 TDD, Single sign-on; FRD
// FR-56): a TXT record commons-verify=<token> at _commons-verify.<domain>.
// The first workspace to verify a domain keeps it (partial unique index).

const DAY_MS = 24 * 60 * 60 * 1000;
const ELSEWHERE = "This domain is verified by another workspace.";

export const recordName = (domain: string) => `_commons-verify.${domain}`;
export const recordValue = (token: string) => `commons-verify=${token}`;

type TxtResolver = (name: string) => Promise<string[]>;

// One try of three seconds; a record split into parts is joined.
const systemTxt: TxtResolver = async (name) => (await new Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 }).resolveTxt(name)).map((parts) => parts.join(""));
let resolveTxt: TxtResolver = systemTxt;

// Tests only: answer TXT lookups without DNS. Pass null to restore it.
export function setTxtResolverForTests(fn: TxtResolver | null): void {
  resolveTxt = fn ?? systemTxt;
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Any DNS failure, a timeout included, counts as "not there yet".
export async function hasRecord(domain: string, token: string): Promise<boolean> {
  try {
    const values = await resolveTxt(recordName(domain));
    return values.some((value) => same(value.trim(), recordValue(token)));
  } catch {
    return false;
  }
}

export function domainView(row: WorkspaceDomain, verifiedElsewhere: boolean): DomainView {
  return {
    id: row.id,
    domain: row.domain,
    token: row.token,
    record: { name: recordName(row.domain), value: recordValue(row.token) },
    verifiedAt: row.verifiedAt,
    lastCheckedAt: row.lastCheckedAt,
    checkUntil: row.checkUntil,
    verifiedElsewhere,
  };
}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// The schema lower-cases and checks the shape; this checks each label.
function checkedDomain(input: string): string {
  const domain = input.replace(/\.$/, "");
  if (!domain.includes(".") || !domain.split(".").every((label) => LABEL.test(label))) throw new AppError("BAD_REQUEST", "Enter a domain such as acme.com.");
  if (PUBLIC_EMAIL_DOMAINS.has(domain)) throw new AppError("BAD_REQUEST", "Anyone can have an address at this domain. Add a domain your organization owns.");
  return domain;
}

const verifiedBy = (domain: string, workspaceId: string) =>
  prisma.workspaceDomain.findFirst({ where: { domain, verifiedAt: { not: null }, workspaceId: { not: workspaceId } }, select: { id: true } });

// Marks a domain verified when its record is there. Answers the row as it is now.
async function check(row: WorkspaceDomain, actor: AuditActor, now: Date, client?: SsoContext["client"]): Promise<WorkspaceDomain> {
  const found = await hasRecord(row.domain, row.token);
  if (!found) {
    // Gone or verified meanwhile: nothing to mark.
    await prisma.workspaceDomain.updateMany({ where: { id: row.id, verifiedAt: null }, data: { lastCheckedAt: now } });
    return (await prisma.workspaceDomain.findUnique({ where: { id: row.id } })) ?? row;
  }
  try {
    const changed = await prisma.$transaction(async (tx) => {
      const { count } = await tx.workspaceDomain.updateMany({ where: { id: row.id, verifiedAt: null }, data: { verifiedAt: now, lastCheckedAt: now } });
      if (!count) return false;
      await recordAudit(tx, { workspaceId: row.workspaceId, actor, action: "DOMAIN_VERIFIED", target: { type: "DOMAIN", id: row.id, label: row.domain }, details: { domain: row.domain }, client });
      return true;
    });
    if (changed) {
      emitLive({ k: "sso.changed", w: row.workspaceId });
      // Members at this domain now have to use SSO too (FR-62).
      const workspace = await prisma.workspace.findUnique({ where: { id: row.workspaceId }, select: { ssoRequired: true, ownerId: true } });
      if (workspace?.ssoRequired) await endSessionsWithoutSso(row.workspaceId, workspace.ownerId);
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      await prisma.workspaceDomain.updateMany({ where: { id: row.id, verifiedAt: null }, data: { lastCheckedAt: now } });
      throw new AppError("CONFLICT", ELSEWHERE);
    }
    throw error;
  }
  return prisma.workspaceDomain.findUniqueOrThrow({ where: { id: row.id } });
}

export const domainService = {
  async addDomain(userId: string, input: { workspaceId: string; domain: string }, context: SsoContext): Promise<DomainView> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    const { workspaceId } = input;
    const domain = checkedDomain(input.domain);
    if (await verifiedBy(domain, workspaceId)) throw new AppError("CONFLICT", ELSEWHERE);
    const row = await prisma.$transaction(async (tx) => {
      await lockForOwner(tx, workspaceId, userId);
      if (await tx.workspaceDomain.findUnique({ where: { workspaceId_domain: { workspaceId, domain } }, select: { id: true } })) {
        throw new AppError("CONFLICT", "This domain is already on the list.");
      }
      if ((await tx.workspaceDomain.count({ where: { workspaceId } })) >= DOMAINS_PER_WORKSPACE) {
        throw new AppError("BAD_REQUEST", `A workspace can have up to ${DOMAINS_PER_WORKSPACE} domains. Remove one first.`);
      }
      const created = await tx.workspaceDomain.create({
        data: { workspaceId, domain, token: randomBytes(24).toString("base64url"), checkUntil: new Date(Date.now() + DOMAIN_CHECK_DAYS * DAY_MS) },
      });
      await recordAudit(tx, { workspaceId, actor: { type: "USER", userId, role: "OWNER" }, action: "DOMAIN_ADDED", target: { type: "DOMAIN", id: created.id, label: domain }, details: { domain }, client: context.client });
      return created;
    });
    emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    return domainView(row, false);
  },

  // "Verify": looks now, also after the automatic checks ended.
  async checkDomain(userId: string, input: { workspaceId: string; domainId: string }, context: SsoContext): Promise<DomainView> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    const row = await prisma.workspaceDomain.findFirst({ where: { id: input.domainId, workspaceId: input.workspaceId } });
    if (!row) throw new AppError("NOT_FOUND", "That domain was already removed.");
    if (row.verifiedAt) return domainView(row, false);
    if (await verifiedBy(row.domain, row.workspaceId)) throw new AppError("CONFLICT", ELSEWHERE);
    return domainView(await check(row, { type: "USER", userId, role: "OWNER" }, new Date(), context.client), false);
  },

  // Without a verified domain nobody could be asked to use SSO, so requiring
  // it ends with the last one.
  async removeDomain(userId: string, input: { workspaceId: string; domainId: string }, context: SsoContext): Promise<{ success: true }> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    const { workspaceId, domainId } = input;
    await prisma.$transaction(async (tx) => {
      const workspace = await lockForOwner(tx, workspaceId, userId);
      const row = await tx.workspaceDomain.findFirst({ where: { id: domainId, workspaceId } });
      if (!row) throw new AppError("NOT_FOUND", "That domain was already removed.");
      await tx.workspaceDomain.delete({ where: { id: row.id } });
      const actor = { type: "USER" as const, userId, role: "OWNER" as const };
      await recordAudit(tx, { workspaceId, actor, action: "DOMAIN_REMOVED", target: { type: "DOMAIN", id: row.id, label: row.domain }, details: { domain: row.domain, verified: Boolean(row.verifiedAt) }, client: context.client });
      if (workspace.ssoRequired && !(await tx.workspaceDomain.count({ where: { workspaceId, verifiedAt: { not: null } } }))) {
        await tx.workspace.update({ where: { id: workspaceId }, data: { ssoRequired: false } });
        await recordAudit(tx, { workspaceId, actor, action: "SSO_ENFORCED", target: { type: "SSO", id: workspaceId, label: "Require SSO" }, details: { required: false, reason: "last verified domain removed" }, client: context.client });
      }
    });
    emitLive({ k: "sso.changed", w: workspaceId, by: userId });
    return { success: true };
  },
};

// For the sweep: one pending domain, checked as Commons. A domain another
// workspace verified first stays pending.
export async function checkPending(row: WorkspaceDomain, now: Date): Promise<boolean> {
  try {
    return Boolean((await check(row, "system", now)).verifiedAt);
  } catch (error) {
    if (error instanceof AppError) return false;
    throw error;
  }
}
