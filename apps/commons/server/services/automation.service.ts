import {
  ruleDefinitionSchema,
  RULE_RUNS_SHOWN,
  type AutomationRunView,
  type AutomationTemplate,
  type AutomationView,
  type CreateAutomationInput,
  type RuleAction,
  type RuleCondition,
  type RuleDefinition,
  type RuleTrigger,
  type UpdateAutomationInput,
} from "@repo/validators/automation";
import type { Prisma, WorkspaceRole } from "../../app/generated/prisma/client";

import { positionBetween } from "../../lib/pages/order";
import { automationTemplates } from "../../lib/work/automation-templates";
import { MAX_RULES, RUN_RETENTION_DAYS } from "../../lib/work/limits";
import { summarizeRule, type RuleNames } from "../../lib/work/rule-summary";
import { INVALID_RULE } from "../automation/engine";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { isManager, requireManager, requireWorkMember } from "../work/work.access";
import { activityActorLabel, memberLabel, recordActivity } from "./activity.service";
import { fullMemberWhere } from "../enterprise/membership";

type Tx = Prisma.TransactionClient;
type Db = Tx;

// Automations (work FRD, F15, FR-61 to FR-69, Permissions; TDD, APIs). Every
// member reads the rules and their logs; managers create, edit, reorder,
// turn on and off and delete them. A workspace has at most MAX_RULES rules.
// Rules are validated on save against their trigger (the validators) and the
// workspace: members, projects and public channels they name must exist; a
// rule whose references went away since shows its problems and cannot be
// turned on until edited (the engine fails such runs with a reason).
//
// Live: creating a rule writes AUTOMATION_CREATED (automation.changed
// reaches every tab through the activity notice); other edits emit
// automation.changed (w) themselves; runs emit it from the engine.

const NOT_FOUND = "Rule not found.";
const MANAGERS_ONLY = "Only a workspace owner or admin can change rules.";
export const RULES_LIMIT_MESSAGE = `A workspace can have up to ${MAX_RULES} rules. Delete one to add another.`;
const DAY_MS = 24 * 60 * 60 * 1000;

const RULE_SELECT = {
  id: true, workspaceId: true, name: true, enabled: true, trigger: true, conditions: true, actions: true, position: true,
  createdByLabel: true, failureStreak: true, lastRunAt: true, lastError: true,
} as const satisfies Prisma.AutomationSelect;

type RuleRow = Prisma.AutomationGetPayload<{ select: typeof RULE_SELECT }>;

function parse(row: Pick<RuleRow, "name" | "trigger" | "conditions" | "actions">): RuleDefinition | null {
  const parsed = ruleDefinitionSchema.safeParse({ name: row.name, trigger: row.trigger, conditions: row.conditions, actions: row.actions });
  return parsed.success ? parsed.data : null;
}

// The members, projects and channels a set of rules names.
type References = { members: Set<string>; projects: Set<string>; channels: Set<string> };

function referencesOf(definitions: { conditions: readonly RuleCondition[]; actions: readonly RuleAction[] }[]): References {
  const refs: References = { members: new Set(), projects: new Set(), channels: new Set() };
  for (const rule of definitions) {
    for (const condition of rule.conditions) {
      if (condition.type === "assignee" && condition.userId) refs.members.add(condition.userId);
      if (condition.type === "project" && condition.projectId) refs.projects.add(condition.projectId);
    }
    for (const action of rule.actions) {
      if (action.type === "assign" && action.to.kind === "member") refs.members.add(action.to.userId);
      if (action.type === "notify" && action.who.kind === "member") refs.members.add(action.who.userId);
      if (action.type === "moveToProject" && action.projectId) refs.projects.add(action.projectId);
      if (action.type === "postInChannel") refs.channels.add(action.conversationId);
    }
  }
  return refs;
}

type Lookup = {
  names: RuleNames;
  // Members still in the workspace; projects of the workspace; channels by state.
  members: Set<string>;
  projects: Set<string>;
  channels: Map<string, { name: string; public: boolean; archived: boolean }>;
};

async function lookup(db: Db, workspaceId: string, refs: References): Promise<Lookup> {
  const [users, members, projects, channels] = await Promise.all([
    refs.members.size ? db.user.findMany({ where: { id: { in: [...refs.members] } }, select: { id: true, name: true, username: true } }) : [],
    refs.members.size ? db.workspaceMember.findMany({ where: { ...fullMemberWhere(workspaceId), userId: { in: [...refs.members] } }, select: { userId: true } }) : [],
    refs.projects.size ? db.project.findMany({ where: { workspaceId, id: { in: [...refs.projects] } }, select: { id: true, name: true } }) : [],
    refs.channels.size ? db.conversation.findMany({ where: { workspaceId, id: { in: [...refs.channels] } }, select: { id: true, name: true, kind: true, archivedAt: true } }) : [],
  ]);
  return {
    names: {
      members: new Map(users.map((user) => [user.id, activityActorLabel(user)])),
      projects: new Map(projects.map((project) => [project.id, project.name])),
      channels: new Map(channels.map((channel) => [channel.id, channel.name ?? "channel"])),
    },
    members: new Set(members.map((member) => member.userId)),
    projects: new Set(projects.map((project) => project.id)),
    channels: new Map(channels.map((channel) => [channel.id, { name: channel.name ?? "channel", public: channel.kind === "PUBLIC_CHANNEL", archived: Boolean(channel.archivedAt) }])),
  };
}

// What no longer resolves (FR-67), in words the builder shows.
export function ruleProblems(definition: RuleDefinition | null, found: Lookup): string[] {
  if (!definition) return [INVALID_RULE];
  const problems = new Set<string>();
  const refs = referencesOf([definition]);
  for (const userId of refs.members) {
    if (!found.members.has(userId)) problems.add(`${found.names.members?.get(userId) ?? "A member this rule names"} is no longer in the workspace.`);
  }
  for (const projectId of refs.projects) {
    if (!found.projects.has(projectId)) problems.add("A project this rule uses was deleted.");
  }
  for (const channelId of refs.channels) {
    const channel = found.channels.get(channelId);
    if (!channel) problems.add("The channel this rule posts in was deleted.");
    else if (!channel.public) problems.add("Rules post only in public channels.");
    else if (channel.archived) problems.add(`#${channel.name} is archived.`);
  }
  return [...problems];
}

async function checkReferences(db: Db, workspaceId: string, definition: RuleDefinition) {
  const problems = ruleProblems(definition, await lookup(db, workspaceId, referencesOf([definition])));
  if (problems.length) throw new AppError("BAD_REQUEST", problems[0]!);
}

async function runCounts(db: Db, ruleIds: string[], now = new Date()): Promise<Map<string, number>> {
  if (!ruleIds.length) return new Map();
  const rows = await db.automationRun.groupBy({
    by: ["automationId"],
    where: { automationId: { in: ruleIds }, outcome: { in: ["DONE", "FAILED"] }, createdAt: { gt: new Date(now.getTime() - RUN_RETENTION_DAYS * DAY_MS) } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.automationId, row._count._all]));
}

async function views(db: Db, workspaceId: string, rows: RuleRow[], role: WorkspaceRole): Promise<AutomationView[]> {
  const definitions = rows.map(parse);
  const [found, counts] = await Promise.all([
    lookup(db, workspaceId, referencesOf(definitions.filter((definition): definition is RuleDefinition => definition !== null))),
    runCounts(db, rows.map((row) => row.id)),
  ]);
  return rows.map((row, index) => {
    const definition = definitions[index] ?? null;
    const conditions = definition?.conditions ?? (Array.isArray(row.conditions) ? row.conditions as RuleCondition[] : []);
    const actions = definition?.actions ?? (Array.isArray(row.actions) ? row.actions as RuleAction[] : []);
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      trigger: row.trigger as RuleTrigger,
      conditions,
      actions,
      summary: summarizeRule({ trigger: row.trigger as RuleTrigger, conditions, actions }, found.names),
      position: row.position,
      createdBy: row.createdByLabel,
      failureStreak: row.failureStreak,
      lastRunAt: row.lastRunAt,
      lastError: row.lastError,
      runs30d: counts.get(row.id) ?? 0,
      problems: ruleProblems(definition, found),
      viewer: { canManage: isManager(role) },
    };
  });
}

async function loadRule(db: Db, workspaceId: string, automationId: string): Promise<RuleRow> {
  const row = await db.automation.findFirst({ where: { id: automationId, workspaceId }, select: RULE_SELECT });
  if (!row) throw new AppError("NOT_FOUND", NOT_FOUND);
  return row;
}

// The rule row, locked until commit, so edits of one rule take turns.
async function lockRule(tx: Tx, workspaceId: string, automationId: string): Promise<RuleRow> {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Automation" WHERE "id" = ${automationId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
  if (!locked.length) throw new AppError("NOT_FOUND", NOT_FOUND);
  return loadRule(tx, workspaceId, automationId);
}

// Creations and moves in one workspace take turns (limit and positions).
const lockWorkspaceRules = (tx: Tx, workspaceId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`automations:${workspaceId}`}))`;

const json = (value: unknown) => value as Prisma.InputJsonValue;

function announce(workspaceId: string, by: string) {
  emitLive({ k: "automation.changed", w: workspaceId, by });
}

export const automationService = {
  async list(userId: string, input: { workspaceId: string }): Promise<AutomationView[]> {
    const role = await requireWorkMember(prisma, userId, input.workspaceId);
    const rows = await prisma.automation.findMany({
      where: { workspaceId: input.workspaceId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: RULE_SELECT,
      take: MAX_RULES * 2,
    });
    return views(prisma, input.workspaceId, rows, role);
  },

  async get(userId: string, input: { workspaceId: string; automationId: string }): Promise<AutomationView> {
    const role = await requireWorkMember(prisma, userId, input.workspaceId);
    const [view] = await views(prisma, input.workspaceId, [await loadRule(prisma, input.workspaceId, input.automationId)], role);
    return view!;
  },

  async create(userId: string, input: CreateAutomationInput): Promise<AutomationView> {
    return prisma.$transaction(async (tx) => {
      const role = await requireManager(tx, userId, input.workspaceId, MANAGERS_ONLY);
      await lockWorkspaceRules(tx, input.workspaceId);
      if (await tx.automation.count({ where: { workspaceId: input.workspaceId } }) >= MAX_RULES) throw new AppError("CONFLICT", RULES_LIMIT_MESSAGE);
      await checkReferences(tx, input.workspaceId, input.rule);
      const label = await memberLabel(tx, userId);
      const last = await tx.automation.findFirst({ where: { workspaceId: input.workspaceId }, orderBy: [{ position: "desc" }, { id: "desc" }], select: { position: true } });
      const created = await tx.automation.create({
        data: {
          workspaceId: input.workspaceId,
          name: input.rule.name.trim(),
          enabled: input.enabled,
          trigger: input.rule.trigger,
          conditions: json(input.rule.conditions),
          actions: json(input.rule.actions),
          position: positionBetween(last?.position ?? null, null),
          createdById: userId,
          createdByLabel: label,
        },
        select: RULE_SELECT,
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId, actorUserId: userId, actorLabel: label,
        kind: "AUTOMATION_CREATED", subjectType: "AUTOMATION", subjectId: created.id, summary: { name: created.name },
      });
      const [view] = await views(tx, input.workspaceId, [created], role);
      return view!;
    });
  },

  // Editing starts the rule's failure count again: the edit is usually the fix.
  async update(userId: string, input: UpdateAutomationInput): Promise<AutomationView> {
    return prisma.$transaction(async (tx) => {
      const role = await requireManager(tx, userId, input.workspaceId, MANAGERS_ONLY);
      await lockRule(tx, input.workspaceId, input.automationId);
      await checkReferences(tx, input.workspaceId, input.rule);
      const updated = await tx.automation.update({
        where: { id: input.automationId },
        data: {
          name: input.rule.name.trim(),
          trigger: input.rule.trigger,
          conditions: json(input.rule.conditions),
          actions: json(input.rule.actions),
          failureStreak: 0,
        },
        select: RULE_SELECT,
      });
      announce(input.workspaceId, userId);
      const [view] = await views(tx, input.workspaceId, [updated], role);
      return view!;
    });
  },

  // Turning a rule on checks it again: a rule naming something gone stays off.
  async setEnabled(userId: string, input: { workspaceId: string; automationId: string; enabled: boolean }): Promise<AutomationView> {
    return prisma.$transaction(async (tx) => {
      const role = await requireManager(tx, userId, input.workspaceId, MANAGERS_ONLY);
      const row = await lockRule(tx, input.workspaceId, input.automationId);
      if (row.enabled === input.enabled) {
        const [view] = await views(tx, input.workspaceId, [row], role);
        return view!;
      }
      if (input.enabled) {
        const definition = parse(row);
        if (!definition) throw new AppError("BAD_REQUEST", INVALID_RULE);
        await checkReferences(tx, input.workspaceId, definition);
      }
      const updated = await tx.automation.update({
        where: { id: row.id },
        data: { enabled: input.enabled, ...(input.enabled ? { failureStreak: 0 } : {}) },
        select: RULE_SELECT,
      });
      announce(input.workspaceId, userId);
      const [view] = await views(tx, input.workspaceId, [updated], role);
      return view!;
    });
  },

  // Rule order (FR-66: rules with the same trigger run in this order).
  // beforeId is the rule that ends up just above, afterId the one just below.
  async reorder(userId: string, input: { workspaceId: string; automationId: string; beforeId?: string | null; afterId?: string | null }): Promise<{ ok: true }> {
    return prisma.$transaction(async (tx) => {
      await requireManager(tx, userId, input.workspaceId, MANAGERS_ONLY);
      await lockWorkspaceRules(tx, input.workspaceId);
      const row = await lockRule(tx, input.workspaceId, input.automationId);
      const siblings = await tx.automation.findMany({
        where: { workspaceId: input.workspaceId, id: { not: row.id } },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, position: true },
      });
      const aboveIndex = input.beforeId ? siblings.findIndex((sibling) => sibling.id === input.beforeId) : -1;
      const belowIndex = input.afterId ? siblings.findIndex((sibling) => sibling.id === input.afterId) : -1;
      if ((input.beforeId && aboveIndex < 0) || (input.afterId && belowIndex < 0)) throw new AppError("NOT_FOUND", NOT_FOUND);
      let above: string | null;
      let below: string | null;
      if (aboveIndex >= 0) {
        above = siblings[aboveIndex]!.position;
        below = siblings[aboveIndex + 1]?.position ?? null;
      } else if (belowIndex >= 0) {
        above = siblings[belowIndex - 1]?.position ?? null;
        below = siblings[belowIndex]!.position;
      } else {
        // Neither named: to the end.
        above = siblings.at(-1)?.position ?? null;
        below = null;
      }
      // Rules created at the same moment can share a position: then go just after.
      const position = above !== null && below !== null && above >= below ? positionBetween(above, null) : positionBetween(above, below);
      if (position !== row.position) {
        await tx.automation.update({ where: { id: row.id }, data: { position } });
        announce(input.workspaceId, userId);
      }
      return { ok: true as const };
    });
  },

  async delete(userId: string, input: { workspaceId: string; automationId: string }): Promise<{ ok: true }> {
    return prisma.$transaction(async (tx) => {
      await requireManager(tx, userId, input.workspaceId, MANAGERS_ONLY);
      const row = await lockRule(tx, input.workspaceId, input.automationId);
      // Its runs go with it (cascade).
      await tx.automation.delete({ where: { id: row.id } });
      announce(input.workspaceId, userId);
      return { ok: true as const };
    });
  },

  // The run log (FR-68): the last 100 runs of the last 30 days, newest first.
  async runs(userId: string, input: { workspaceId: string; automationId: string }): Promise<AutomationRunView[]> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const rule = await loadRule(prisma, input.workspaceId, input.automationId);
    const rows = await prisma.automationRun.findMany({
      where: { automationId: rule.id, createdAt: { gt: new Date(Date.now() - RUN_RETENTION_DAYS * DAY_MS) } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: RULE_RUNS_SHOWN,
      select: { id: true, subjectLabel: true, outcome: true, detail: true, actionCount: true, createdAt: true },
    });
    return rows.map((run) => ({
      id: run.id,
      trigger: rule.trigger as RuleTrigger,
      subjectLabel: run.subjectLabel,
      outcome: run.outcome,
      detail: run.detail,
      actionCount: run.actionCount,
      at: run.createdAt,
    }));
  },

  // The gallery (FR-69), filled in for this workspace: the cycle template
  // posts in its general (or first) public channel.
  async templates(userId: string, input: { workspaceId: string }): Promise<AutomationTemplate[]> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const channel = await prisma.conversation.findFirst({
      where: { workspaceId: input.workspaceId, kind: "PUBLIC_CHANNEL", archivedAt: null },
      orderBy: [{ isGeneral: "desc" }, { name: "asc" }],
      select: { id: true },
    });
    return automationTemplates({ channelId: channel?.id ?? null, userId });
  },
};
