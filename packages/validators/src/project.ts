import { z } from "zod";

import { dateOnlySchema } from "./decision";
import type { DeliveryChip, MemberRef, TaskStatusValue } from "./task";

const id = z.string().cuid();

// Projects (work FRD, FR-29 to FR-34): a group of tasks toward one or more
// decisions, with a lead, a status and a target date.

export const PROJECT_STATUSES = ["PLANNED", "ACTIVE", "PAUSED", "COMPLETED", "CANCELED"] as const;
export type ProjectStatusValue = (typeof PROJECT_STATUSES)[number];
export const PROJECT_NAME_MAX = 80;
export const PROJECT_DESCRIPTION_MAX = 10_000;
export const PROJECTS_MAX = 200;
export const PROJECT_DECISIONS_MAX = 10;

const name = z.string().trim().min(1, "Name the project.").max(PROJECT_NAME_MAX, `Keep the name under ${PROJECT_NAME_MAX} characters.`);
const description = z.string().max(PROJECT_DESCRIPTION_MAX, `Keep the description under ${PROJECT_DESCRIPTION_MAX.toLocaleString("en")} characters.`);
// One emoji (a few code points at most), or none.
const icon = z.string().trim().min(1).max(16).nullable();
const decisionIds = z.array(id).max(PROJECT_DECISIONS_MAX, `Up to ${PROJECT_DECISIONS_MAX} decisions.`).refine((ids) => new Set(ids).size === ids.length, { message: "Each decision once." });

export const listProjectsInputSchema = z.object({
  workspaceId: id,
  statuses: z.array(z.enum(PROJECT_STATUSES)).max(PROJECT_STATUSES.length).optional(),
  leadId: z.union([id, z.literal("none")]).optional(),
});

export const projectRefInputSchema = z.object({ workspaceId: id, projectId: id });

export const createProjectInputSchema = z.object({
  workspaceId: id,
  name,
  icon: icon.default(null),
  description: description.default(""),
  leadId: id.nullable().default(null),
  status: z.enum(PROJECT_STATUSES).default("PLANNED"),
  targetDate: dateOnlySchema.nullable().default(null),
  decisionIds: decisionIds.default([]),
});

export const updateProjectInputSchema = z.object({
  workspaceId: id,
  projectId: id,
  name: name.optional(),
  icon: icon.optional(),
  description: description.optional(),
  leadId: id.nullable().optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  targetDate: dateOnlySchema.nullable().optional(),
}).refine((value) => ["name", "icon", "description", "leadId", "status", "targetDate"].some((field) => value[field as keyof typeof value] !== undefined), { message: "Choose something to change." });

export const setProjectDecisionsInputSchema = z.object({ workspaceId: id, projectId: id, decisionIds });

// Completing with open tasks (FR-32, F8.3): cancel them, leave them, or move
// them to another project.
export const completeProjectInputSchema = z.object({
  workspaceId: id,
  projectId: id,
  openTasks: z.discriminatedUnion("action", [
    z.object({ action: z.literal("cancel") }),
    z.object({ action: z.literal("leave") }),
    z.object({ action: z.literal("move"), projectId: id }),
  ]).default({ action: "leave" }),
});

export const deleteProjectInputSchema = z.object({ workspaceId: id, projectId: id });

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type ProjectListItem = {
  id: string;
  name: string;
  icon: string | null;
  status: ProjectStatusValue;
  lead: MemberRef | null;
  targetDate: Date | null;
  // Done over not Canceled (FR-30).
  progress: { done: number; total: number };
  overdue: number;
  decisions: { id: string; number: number | null; question: string }[];
  updatedAt: Date;
};

export type ProjectDetail = ProjectListItem & {
  description: string;
  startedAt: Date | null;
  completedAt: Date | null;
  createdBy: { id: string | null; label: string };
  byStatus: Record<TaskStatusValue, number>;
  decisionChips: DeliveryChip[];
  viewer: { canEdit: boolean; canDelete: boolean };
};

export type ListProjectsInput = z.infer<typeof listProjectsInputSchema>;
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectInputSchema>;
export type CompleteProjectInput = z.infer<typeof completeProjectInputSchema>;
