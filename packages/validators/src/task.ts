import { z } from "zod";

import { dateOnlySchema } from "./decision";

const id = z.string().cuid();

// Tasks (work FRD, FR-1 to FR-16), task comments (FR-14 to FR-16) and decision
// delivery (FR-17 to FR-28). Inputs for the task, taskComment and delivery
// routers, and the output types every work screen builds against.

export const TASK_STATUSES = ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELED"] as const;
export type TaskStatusValue = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;
export type TaskPriorityValue = (typeof TASK_PRIORITIES)[number];
// Points (FR-3): none, 1, 2, 3, 5 or 8.
export const TASK_ESTIMATES = [1, 2, 3, 5, 8] as const;
export type TaskEstimate = (typeof TASK_ESTIMATES)[number];
export const TASK_SOURCE_KINDS = ["FOLLOW_UP", "ACTION_ITEM", "MESSAGE", "COMMENT"] as const;
export type TaskSourceKindValue = (typeof TASK_SOURCE_KINDS)[number];

export const TASK_TITLE_MAX = 200;
export const TASK_DESCRIPTION_MAX = 20_000;
export const TASK_COMMENT_MAX = 4_000;
export const TASK_QUOTE_MAX = 300;
export const TASK_BULK_MAX = 50;
export const TASK_BOARD_MAX = 500;
export const TASK_PAGE_SIZE = 50;
export const DELIVERY_CHIPS_MAX = 100;
export const FOLLOW_UPS_MAX = 50;
// A prefix is 2 to 5 characters, A to Z and 0 to 9, starting with a letter (FR-2).
export const TASK_PREFIX_PATTERN = /^[A-Z][A-Z0-9]{1,4}$/;
// A key as typed: any case, up to six digits.
export const TASK_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]{1,4}-\d{1,6}$/;

export const taskTitleSchema = z.string().trim().min(1, "Give the task a title.").max(TASK_TITLE_MAX, `Keep the title under ${TASK_TITLE_MAX} characters.`);
export const taskDescriptionSchema = z.string().max(TASK_DESCRIPTION_MAX, `Keep the description under ${TASK_DESCRIPTION_MAX.toLocaleString("en")} characters.`);
export const taskPrefixSchema = z.string().trim().toUpperCase().regex(TASK_PREFIX_PATTERN, "Use 2 to 5 letters or digits, starting with a letter.");
export const taskKeySchema = z.string().trim().regex(TASK_KEY_PATTERN, "Use a key like COM-42.");
const status = z.enum(TASK_STATUSES);
const priority = z.enum(TASK_PRIORITIES);
const estimate = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(8)]);
const commentBody = z.string().trim().min(1, "Write a comment.").max(TASK_COMMENT_MAX, `Keep comments under ${TASK_COMMENT_MAX.toLocaleString("en")} characters.`);
const idempotencyKey = z.string().trim().min(8).max(128);
const unique = (ids: string[]) => new Set(ids).size === ids.length;

// A task by id or by key (aliases resolve too), always within one workspace.
export const taskRefInputSchema = z.object({
  workspaceId: id,
  taskId: id.optional(),
  key: taskKeySchema.optional(),
}).refine((value) => Boolean(value.taskId) !== Boolean(value.key), { message: "Name the task by its id or its key." });

// FR-1, FR-28: from a message or a comment the member can read.
export const taskSourceInputSchema = z.object({
  kind: z.enum(["MESSAGE", "COMMENT"]),
  id,
});

export const createTaskInputSchema = z.object({
  workspaceId: id,
  title: taskTitleSchema,
  description: taskDescriptionSchema.default(""),
  status: status.optional(),
  priority: priority.optional(),
  estimate: estimate.nullable().optional(),
  assigneeId: id.nullable().optional(),
  dueOn: dateOnlySchema.nullable().optional(),
  decisionId: id.nullable().optional(),
  projectId: id.nullable().optional(),
  cycleId: id.nullable().optional(),
  source: taskSourceInputSchema.optional(),
  // Pressing Create twice makes one task.
  idempotencyKey: idempotencyKey.optional(),
  // Enterprise (H7 FR-12): the owning team, an active team of the workspace.
  teamId: id.nullable().optional(),
});

// Any of the FR-3 fields; title and description need the version the editor
// started from, so a concurrent edit is not overwritten silently.
export const updateTaskInputSchema = z.object({
  workspaceId: id,
  taskId: id,
  expectedUpdatedAt: z.coerce.date().optional(),
  title: taskTitleSchema.optional(),
  description: taskDescriptionSchema.optional(),
  status: status.optional(),
  priority: priority.optional(),
  estimate: estimate.nullable().optional(),
  assigneeId: id.nullable().optional(),
  dueOn: dateOnlySchema.nullable().optional(),
  decisionId: id.nullable().optional(),
  projectId: id.nullable().optional(),
  cycleId: id.nullable().optional(),
  // Enterprise (H7 FR-12): the owning team; null clears it.
  teamId: id.nullable().optional(),
}).superRefine((value, ctx) => {
  const fields = ["title", "description", "status", "priority", "estimate", "assigneeId", "dueOn", "decisionId", "projectId", "cycleId", "teamId"] as const;
  if (!fields.some((field) => value[field] !== undefined)) ctx.addIssue({ code: "custom", path: ["title"], message: "Choose something to change." });
  if ((value.title !== undefined || value.description !== undefined) && !value.expectedUpdatedAt) {
    ctx.addIssue({ code: "custom", path: ["expectedUpdatedAt"], message: "Reload the task and try again." });
  }
});

// A board move (FR-35, FR-37): the grouped field, and the neighbours under
// manual order (null: the start or end of the column).
export const moveTaskInputSchema = z.object({
  workspaceId: id,
  taskId: id,
  status: status.optional(),
  assigneeId: id.nullable().optional(),
  priority: priority.optional(),
  beforeId: id.nullable().optional(),
  afterId: id.nullable().optional(),
}).refine((value) => [value.status, value.assigneeId, value.priority].filter((field) => field !== undefined).length <= 1, { message: "Move one field at a time." });

// One field on up to 50 tasks.
export const bulkTaskChangeSchema = z.discriminatedUnion("field", [
  z.object({ field: z.literal("status"), value: status }),
  z.object({ field: z.literal("priority"), value: priority }),
  z.object({ field: z.literal("assignee"), value: id.nullable() }),
  z.object({ field: z.literal("due"), value: dateOnlySchema.nullable() }),
  z.object({ field: z.literal("decision"), value: id.nullable() }),
  z.object({ field: z.literal("project"), value: id.nullable() }),
  z.object({ field: z.literal("cycle"), value: id.nullable() }),
]);

export const bulkUpdateTasksInputSchema = z.object({
  workspaceId: id,
  taskIds: z.array(id).min(1).max(TASK_BULK_MAX, `Up to ${TASK_BULK_MAX} tasks at a time.`).refine(unique, { message: "Each task once." }),
  change: bulkTaskChangeSchema,
});

export const deleteTaskInputSchema = z.object({ workspaceId: id, taskId: id });

// The Tasks page (F2, FR-5): tabs, filters, grouping, sorts and a cursor.
export const TASK_TABS = ["all", "active", "backlog"] as const;
export const TASK_GROUPS = ["status", "assignee", "priority", "project", "decision", "none"] as const;
export const TASK_SORTS = ["manual", "priority", "due", "created", "updated"] as const;
export const TASK_DUE_FILTERS = ["overdue", "week", "none"] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export type TaskGroup = (typeof TASK_GROUPS)[number];
export type TaskSort = (typeof TASK_SORTS)[number];

// "me" and "none" are allowed where the FRD lists them.
export const taskFiltersSchema = z.object({
  statuses: z.array(status).max(TASK_STATUSES.length).optional(),
  assignee: z.union([id, z.literal("me"), z.literal("none")]).optional(),
  priorities: z.array(priority).max(TASK_PRIORITIES.length).optional(),
  decision: z.union([id, z.literal("none")]).optional(),
  project: z.union([id, z.literal("none")]).optional(),
  cycle: z.union([id, z.literal("none"), z.literal("current")]).optional(),
  due: z.enum(TASK_DUE_FILTERS).optional(),
  query: z.string().trim().max(200).optional(),
  // Enterprise (H7 FR-12): a team's id, or "none".
  team: z.union([id, z.literal("none")]).optional(),
});
export type TaskFilters = z.infer<typeof taskFiltersSchema>;

export const listTasksInputSchema = z.object({
  workspaceId: id,
  tab: z.enum(TASK_TABS).default("all"),
  filters: taskFiltersSchema.default({}),
  group: z.enum(TASK_GROUPS).default("status"),
  sort: z.enum(TASK_SORTS).default("manual"),
  cursor: z.string().max(200).optional(),
  take: z.number().int().min(1).max(100).default(TASK_PAGE_SIZE),
});

export const BOARD_GROUPS = ["status", "assignee", "priority"] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];

export const taskBoardInputSchema = z.object({
  workspaceId: id,
  filters: taskFiltersSchema.default({}),
  group: z.enum(BOARD_GROUPS).default("status"),
  showCanceled: z.boolean().default(false),
});

// My tasks (F2.3, FR-8): across workspaces, with H4 action items.
export const myTasksInputSchema = z.object({
  workspaceId: id.optional(),
  includeActionItems: z.boolean().default(true),
});

export const taskHistoryInputSchema = z.object({
  workspaceId: id,
  taskId: id,
  cursor: z.string().max(200).optional(),
});

export const setTaskPrefixInputSchema = z.object({ workspaceId: id, prefix: taskPrefixSchema });

// The decision picker (FR-17): the workspace's decisions by number ("7",
// "D7", "#7") or words of the question; newest first.
// selectedId comes first when given, so the picker can name its value.
export const taskDecisionOptionsInputSchema = z.object({ workspaceId: id, query: z.string().trim().max(200).default(""), selectedId: id.nullish() });
export const taskPrefixInputSchema = z.object({ workspaceId: id });

// ---------------------------------------------------------------------------
// Task comments (FR-15)
// ---------------------------------------------------------------------------

export const listTaskCommentsInputSchema = z.object({ workspaceId: id, taskId: id });
export const createTaskCommentInputSchema = z.object({ workspaceId: id, taskId: id, body: commentBody });
export const editTaskCommentInputSchema = z.object({ workspaceId: id, commentId: id, body: commentBody });
export const deleteTaskCommentInputSchema = z.object({ workspaceId: id, commentId: id });

// ---------------------------------------------------------------------------
// Delivery (FR-17 to FR-28)
// ---------------------------------------------------------------------------

export const deliveryForDecisionInputSchema = z.object({ workspaceId: id, decisionId: id });

export const deliveryChipsInputSchema = z.object({
  workspaceId: id,
  decisionIds: z.array(id).max(DELIVERY_CHIPS_MAX),
});

export const followUpCandidatesInputSchema = z.object({ workspaceId: id, decisionId: id });

export const followUpDraftSchema = z.object({
  // The candidate line as listed (FR-18); the title may be edited.
  line: z.string().trim().min(1).max(TASK_TITLE_MAX),
  title: taskTitleSchema,
  assigneeId: id.nullable().default(null),
  dueOn: dateOnlySchema.nullable().default(null),
});

export const createFromFollowUpsInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
  drafts: z.array(followUpDraftSchema).min(1).max(FOLLOW_UPS_MAX),
  projectId: id.nullable().default(null),
  cycleId: id.nullable().default(null),
  idempotencyKey,
});

export const dismissSuggestionInputSchema = z.object({ workspaceId: id, decisionId: id });

// One action item, several, or every open one on the page (FR-26).
export const convertActionItemsInputSchema = z.object({
  workspaceId: id,
  pageId: id,
  blockIds: z.array(z.string().min(1).max(64)).min(1).max(100).refine(unique, { message: "Each item once." }).optional(),
  all: z.boolean().default(false),
}).refine((value) => value.all !== Boolean(value.blockIds), { message: "Choose action items, or all of them." });

export const moveToReplacementInputSchema = z.object({ workspaceId: id, decisionId: id });

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type MemberRef = { id: string; label: string; avatarKey: string | null; member: boolean };

// A decision as tasks and chips show it.
export type DecisionSummary = {
  id: string;
  number: number | null;
  question: string;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  deliveredAt: Date | null;
  // The replacement when superseded (FR-17).
  replacement: { id: string; number: number | null; question: string } | null;
};

export type TaskListItem = {
  id: string;
  workspaceId: string;
  key: string;
  number: number;
  title: string;
  status: TaskStatusValue;
  priority: TaskPriorityValue;
  estimate: number | null;
  position: string;
  assignee: MemberRef | null;
  dueOn: Date | null;
  decision: { id: string; number: number | null; question: string; status: DecisionSummary["status"] } | null;
  project: { id: string; name: string; icon: string | null } | null;
  cycle: { id: string; number: number } | null;
  // The most advanced linked pull request state, for the row icon (F2.2).
  pullRequest: { state: "OPEN" | "DRAFT" | "MERGED" | "CLOSED" | "UNKNOWN"; reviewRequested: boolean } | null;
  createdAt: Date;
  updatedAt: Date;
};

// Where a task came from (FR-19, FR-26, FR-28). Private sources show only a
// generic title to people who cannot read them (NFR-14).
export type TaskSource =
  | { kind: "FOLLOW_UP"; quote: string | null; decisionId: string | null }
  | { kind: "ACTION_ITEM"; quote: string | null; pageId: string | null; blockId: string | null; title: string; readable: boolean }
  | { kind: "MESSAGE"; quote: string | null; conversationId: string | null; messageId: string | null; title: string; readable: boolean }
  | { kind: "COMMENT"; quote: string | null; discussionId: string | null; commentId: string | null; title: string; readable: boolean };

export type TaskDetail = TaskListItem & {
  description: string;
  createdBy: { id: string | null; label: string; ruleId: string | null };
  source: TaskSource | null;
  decision: DecisionSummary | null;
  // The owning team (H7 FR-12).
  teamId: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
  prefixes: { current: string; aliases: string[] };
  viewer: { canDelete: boolean };
};

export type TaskHistoryItem = {
  id: string;
  field: string;
  from: unknown;
  to: unknown;
  actor: { id: string | null; label: string; ruleId: string | null; kind: "member" | "rule" | "github" | "system" };
  at: Date;
};

export type TaskCommentView = {
  id: string;
  body: string;
  author: { id: string | null; label: string; avatarKey: string | null; ruleId: string | null };
  createdAt: Date;
  editedAt: Date | null;
  deleted: boolean;
  viewer: { canEdit: boolean; canDelete: boolean };
};

export type TaskListResult = {
  items: TaskListItem[];
  // Counts per group value for the current filters (one groupBy).
  groups: { value: string | null; count: number }[];
  nextCursor: string | null;
};

export type BoardColumn = {
  // A status, priority or member id; null for "No one".
  value: string | null;
  label: string;
  count: number;
  cards: TaskListItem[];
  // More than shown: "Show more" (beyond 50 per column).
  more: boolean;
};

export type BoardResult = { group: BoardGroup; columns: BoardColumn[]; truncated: boolean };

// My tasks (FR-8): a task, or an unconverted H4 action item.
export type MyTaskItem =
  | { kind: "task"; workspace: { id: string; name: string }; task: TaskListItem }
  | { kind: "actionItem"; workspace: { id: string; name: string }; actionItem: { id: string; pageId: string; pageTitle: string; blockId: string; text: string; dueOn: Date | null } };

export type MyTasksGroup = "overdue" | "today" | "week" | "later" | "none";
export type MyTasksResult = { groups: { group: MyTasksGroup; items: MyTaskItem[] }[] };

export type DecisionOption = DecisionSummary & { decidedAt: Date | null };

export type TaskPrefixInfo = { prefix: string | null; proposed: string; aliases: string[]; canChange: boolean };

// Delivery (FR-21, FR-22).
export type DeliverySummary = {
  total: number;
  done: number;
  canceled: number;
  byStatus: Record<TaskStatusValue, number>;
  delivered: boolean;
  deliveredAt: Date | null;
};

export type DeliveryChip = { decisionId: string; total: number; done: number; canceled: number; delivered: boolean };

export type DeliveryLinkItem = {
  id: string;
  kind: "PULL_REQUEST" | "ISSUE" | "COMMIT";
  repoFullName: string;
  number: number | null;
  sha: string | null;
  title: string | null;
  url: string;
  state: "OPEN" | "DRAFT" | "MERGED" | "CLOSED" | "UNKNOWN";
  reviewRequested: boolean;
  author: { login: string | null; member: MemberRef | null };
  taskKey: string | null;
};

export type DeliveryView = {
  decision: DecisionSummary;
  summary: DeliverySummary;
  tasks: TaskListItem[];
  projects: { id: string; name: string; icon: string | null; status: string; total: number; done: number }[];
  links: DeliveryLinkItem[];
  // F6.4: a superseded decision with open tasks.
  openOnReplaced: number;
  viewer: { canMoveToReplacement: boolean; showFollowUpBanner: boolean };
};

export type FollowUpCandidate = { line: string; normalized: string };

export type CreateTaskResult = { id: string; key: string; number: number };

export type ConvertActionItemsResult = { tasks: { blockId: string; taskId: string; key: string; created: boolean }[]; skipped: string[] };

export type CreateTaskInput = z.infer<typeof createTaskInputSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskInputSchema>;
export type MoveTaskInput = z.infer<typeof moveTaskInputSchema>;
export type BulkUpdateTasksInput = z.infer<typeof bulkUpdateTasksInputSchema>;
export type BulkTaskChange = z.infer<typeof bulkTaskChangeSchema>;
export type ListTasksInput = z.infer<typeof listTasksInputSchema>;
export type TaskBoardInput = z.infer<typeof taskBoardInputSchema>;
export type MyTasksInput = z.infer<typeof myTasksInputSchema>;
export type TaskRefInput = z.infer<typeof taskRefInputSchema>;
export type CreateFromFollowUpsInput = z.infer<typeof createFromFollowUpsInputSchema>;
export type ConvertActionItemsInput = z.infer<typeof convertActionItemsInputSchema>;
