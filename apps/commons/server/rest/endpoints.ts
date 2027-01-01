import type { z } from "zod";

import {
  restActivity,
  restAuditEntry,
  restAuditQuery,
  restCreateDiscussionBody,
  restCreateReplyBody,
  restDecision,
  restDecisionDetail,
  restDecisionsQuery,
  restDiscussion,
  restDiscussionDetail,
  restList,
  restListQuery,
  restMe,
  restMember,
  restPage,
  restProposeDecisionBody,
  restReply,
  restTask,
  restTaskDetail,
  restTasksQuery,
  restTeam,
  restWorkspace,
  type ApiScope,
  type restError,
} from "@repo/validators/enterprise";

// Every endpoint of the REST API (H7 FRD, FR-35), as data and nothing else:
// the router serves this table (handlers.ts holds what each does), openapi.ts
// documents it and the developers page lists it, so an endpoint can't exist
// without its scope, parameters, response and documentation.
//
// `within` says which workspace the request is about: the router finds it from
// the address, checks that the token works there and spends the workspace's
// budget before the handler runs.

export type RestErrorCode = z.infer<typeof restError>["error"]["code"];

// One HTTP status for each error code (FR-37).
export const REST_ERROR_STATUS: Readonly<Record<RestErrorCode, number>> = {
  unauthorized: 401, forbidden: 403, insufficient_scope: 403, not_found: 404, invalid_request: 400, rate_limited: 429, conflict: 409, internal: 500,
};

export type Within = "workspace" | "decision" | "discussion" | "page" | "task";

export type Endpoint<Query extends z.ZodType | null = z.ZodType | null, Body extends z.ZodType | null = z.ZodType | null, Response extends z.ZodType = z.ZodType> = {
  method: "GET" | "POST";
  path: string;
  tag: string;
  summary: string;
  description?: string;
  // Null: any valid token.
  scope: ApiScope | null;
  within: Within | null;
  query: Query;
  body: Body;
  response: Response;
};

const endpoint = <Query extends z.ZodType | null, Body extends z.ZodType | null, Response extends z.ZodType>(definition: Endpoint<Query, Body, Response>) => definition;

export const ENDPOINTS = {
  getMe: endpoint({
    method: "GET", path: "/me", tag: "Token", summary: "The token and who it acts as",
    scope: null, within: null, query: null, body: null, response: restMe,
  }),
  listWorkspaces: endpoint({
    method: "GET", path: "/workspaces", tag: "Token", summary: "The workspaces the token works in",
    scope: "read", within: null, query: restListQuery, body: null, response: restList(restWorkspace),
  }),
  listMembers: endpoint({
    method: "GET", path: "/workspaces/{id}/members", tag: "People", summary: "Members of a workspace",
    description: "Full members with their roles. Email addresses are never returned.",
    scope: "read", within: "workspace", query: restListQuery, body: null, response: restList(restMember),
  }),
  listTeams: endpoint({
    method: "GET", path: "/workspaces/{id}/teams", tag: "People", summary: "Teams of a workspace",
    scope: "read", within: "workspace", query: restListQuery, body: null, response: restList(restTeam),
  }),
  listDecisions: endpoint({
    method: "GET", path: "/workspaces/{id}/decisions", tag: "Decisions", summary: "Decisions, newest first",
    description: "Filter by status, owning team (its id or handle), updatedSince, and q, which matches the question, outcome and rationale.",
    scope: "read", within: "workspace", query: restDecisionsQuery, body: null, response: restList(restDecision),
  }),
  getDecision: endpoint({
    method: "GET", path: "/decisions/{id}", tag: "Decisions", summary: "One decision with its whole record",
    description: "The fields, deciders, reviews, dissent, links, replacement, the authority it was finalized with, and its source when the token may read it.",
    scope: "read", within: "decision", query: null, body: null, response: restDecisionDetail,
  }),
  proposeDecision: endpoint({
    method: "POST", path: "/workspaces/{id}/decisions", tag: "Decisions", summary: "Propose a decision",
    description: "Proposes a decision from a discussion, as the token's person. Finalizing stays in Commons.",
    scope: "decisions:write", within: "workspace", query: null, body: restProposeDecisionBody, response: restDecisionDetail,
  }),
  listDiscussions: endpoint({
    method: "GET", path: "/workspaces/{id}/discussions", tag: "Discussions", summary: "Discussions, newest first",
    scope: "read", within: "workspace", query: restListQuery, body: null, response: restList(restDiscussion),
  }),
  getDiscussion: endpoint({
    method: "GET", path: "/discussions/{id}", tag: "Discussions", summary: "One discussion with its replies",
    description: "Replies come oldest first. limit and cursor page through them.",
    scope: "read", within: "discussion", query: restListQuery, body: null, response: restDiscussionDetail,
  }),
  createDiscussion: endpoint({
    method: "POST", path: "/workspaces/{id}/discussions", tag: "Discussions", summary: "Start a discussion",
    scope: "discussions:write", within: "workspace", query: null, body: restCreateDiscussionBody, response: restDiscussion,
  }),
  createReply: endpoint({
    method: "POST", path: "/discussions/{id}/replies", tag: "Discussions", summary: "Reply to a discussion",
    description: "parentId answers another reply.",
    scope: "discussions:write", within: "discussion", query: null, body: restCreateReplyBody, response: restReply,
  }),
  listPages: endpoint({
    method: "GET", path: "/workspaces/{id}/pages", tag: "Pages", summary: "Pages and databases",
    description: "A personal token lists the pages its person can read; a workspace token lists the ones every member can. Database rows are pages with a databaseId.",
    scope: "read", within: "workspace", query: restListQuery, body: null, response: restList(restPage),
  }),
  getPage: endpoint({
    method: "GET", path: "/pages/{id}", tag: "Pages", summary: "One page as Markdown",
    scope: "read", within: "page", query: null, body: null, response: restPage,
  }),
  listTasks: endpoint({
    method: "GET", path: "/workspaces/{id}/tasks", tag: "Tasks", summary: "Tasks, newest first",
    description: "Filter by status, owning team (its id or handle) and decision.",
    scope: "read", within: "workspace", query: restTasksQuery, body: null, response: restList(restTask),
  }),
  getTask: endpoint({
    method: "GET", path: "/tasks/{id}", tag: "Tasks", summary: "One task",
    scope: "read", within: "task", query: null, body: null, response: restTaskDetail,
  }),
  listActivity: endpoint({
    method: "GET", path: "/workspaces/{id}/activity", tag: "Activity", summary: "The workspace's activity, newest first",
    description: "The feed every member sees. Summaries are short snapshots, never full text.",
    scope: "read", within: "workspace", query: restListQuery, body: null, response: restList(restActivity),
  }),
  listAudit: endpoint({
    method: "GET", path: "/workspaces/{id}/audit", tag: "Activity", summary: "The audit log, newest first",
    description: "Activity and admin events in one timeline. Needs a workspace token with audit:read. people, actions and via take several values separated by commas.",
    scope: "audit:read", within: "workspace", query: restAuditQuery, body: null, response: restList(restAuditEntry),
  }),
};

export type OperationId = keyof typeof ENDPOINTS;
export const ENDPOINT_LIST = Object.entries(ENDPOINTS) as Array<[OperationId, Endpoint]>;

const ID = /^[a-z0-9]{8,40}$/i;

// "/decisions/{id}" → the endpoint and its id. Ids are checked before any query.
export function findEndpoint(method: string, path: string): { operation: OperationId; endpoint: Endpoint; id: string } | null {
  const parts = path.split("/").filter(Boolean);
  for (const [operation, candidate] of ENDPOINT_LIST) {
    if (candidate.method !== method) continue;
    const pattern = candidate.path.split("/").filter(Boolean);
    if (pattern.length !== parts.length) continue;
    let id = "";
    const matches = pattern.every((part, index) => {
      if (part !== "{id}") return part === parts[index];
      id = parts[index]!;
      return ID.test(id);
    });
    if (matches) return { operation, endpoint: candidate, id };
  }
  return null;
}
