import { randomBytes } from "node:crypto";

import type { Prisma } from "../../app/generated/prisma/client";

// What a webhook says (H7 FRD, FR-43): who did what to which item, never
// full content. `data` takes only the summary fields listed here, so a field
// a later activity kind adds stays inside Commons until someone decides it
// is safe to send. Left out on purpose: excerpts of replies, review notes
// and override reasons, and invite names.

export type WebhookPayload = {
  id: string;
  type: string;
  createdAt: string;
  workspace: { id: string; name: string };
  // Role and guest as they were at the time; id is null when Commons, a rule or an identity provider acted.
  actor: { id: string | null; name: string; role: string | null; via: string; guest: boolean };
  // url is null for something that no longer exists.
  subject: { type: string; id: string; url: string | null };
  data: Record<string, string | number | boolean | null>;
};

const SAFE_FIELDS = new Set([
  // Names, titles and labels.
  "question", "title", "name", "handle", "key", "number", "member", "reviewer", "channel", "pageTitle", "toQuestion", "replacementQuestion", "template",
  // Statuses, roles and choices.
  "status", "type", "change", "role", "previousRole", "via", "left", "response", "previous", "version", "authority", "choice", "result", "nextStep", "nextAt", "dueAt", "until", "byTime",
  // Ids of related items.
  "discussionId", "commentId", "answerCommentId", "decisionId", "pageId", "conversationId", "replacementDecisionId", "toId", "linkId", "reviewerId", "dissentId",
  // Counts.
  "files", "filesAdded", "filesRemoved", "done", "total", "completed", "delivered", "failed", "added", "removed", "pages", "databases", "rows", "tasks",
]);

export function webhookData(summary: Prisma.JsonValue | null | undefined): WebhookPayload["data"] {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return {};
  const data: WebhookPayload["data"] = {};
  for (const [key, value] of Object.entries(summary)) {
    if (!SAFE_FIELDS.has(key)) continue;
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") data[key] = value;
  }
  return data;
}

export function newEventId(): string {
  return `evt_${randomBytes(18).toString("base64url")}`;
}

// Links in a payload open the app; the same fallback as the emails.
export function appOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/+$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://localhost:3000";
}

const GONE = new Set(["DECISION_DELETED", "DISCUSSION_DELETED", "MEMBER_REMOVED"]);

// The app's page for an activity event's subject, as RecentActivity links it.
export function subjectUrl(activity: { workspaceId: string; kind: string; subjectType: string; subjectId: string }, data: WebhookPayload["data"]): string | null {
  if (GONE.has(activity.kind)) return null;
  const base = `${appOrigin()}/workspace/${activity.workspaceId}`;
  const id = encodeURIComponent(activity.subjectId);
  const at = (path: string, value: unknown) => (typeof value === "string" || typeof value === "number" ? `${base}/${path}/${encodeURIComponent(String(value))}` : null);
  switch (activity.subjectType) {
    case "DECISION": return `${base}/decisions/${id}`;
    case "DISCUSSION": return `${base}/discussions/${id}`;
    case "COMMENT":
    case "QUESTION": return at("discussions", data.discussionId);
    case "CHANNEL": return `${base}/c/${id}`;
    case "POLL": return at("c", data.conversationId) ?? at("discussions", data.discussionId);
    case "PAGE": return `${base}/pages/${id}`;
    case "TASK": return at("tasks", data.key);
    case "PROJECT": return `${base}/projects/${id}`;
    case "CYCLE": return at("cycles", data.number);
    case "TEAM": return at("teams", data.handle);
    case "MEMBER": return `${base}/members`;
    case "IMPORT": return `${base}/settings/imports`;
    default: return base;
  }
}

// The exact bytes signed and sent. Stored JSON comes back with its keys
// reordered, so they are written in the documented order; the same event
// always gives the same body, in every attempt and in the delivery log.
export function webhookBody(stored: Prisma.JsonValue): string {
  const { id, type, createdAt, workspace, actor, subject, data } = stored as unknown as WebhookPayload;
  return JSON.stringify({
    id, type, createdAt,
    workspace: { id: workspace.id, name: workspace.name },
    actor: { id: actor.id, name: actor.name, role: actor.role, via: actor.via, guest: actor.guest },
    subject: { type: subject.type, id: subject.id, url: subject.url },
    data,
  });
}
