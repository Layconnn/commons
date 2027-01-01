import { randomUUID } from "node:crypto";
import type { z } from "zod";

import { createDecisionInputSchema } from "@repo/validators/decision";
import type { restCreateDiscussionBody, restCreateReplyBody, restProposeDecisionBody } from "@repo/validators/enterprise";

import { commentService } from "../services/comment.service";
import { decisionService } from "../services/decision.service";
import { discussionService } from "../services/discussion.service";
import { invalidRequest, RestError } from "./errors";
import { serviceKey } from "./idempotency";
import { getDecision, getDiscussion, getReply, type Scope } from "./workspace-reader";

// The API's writes (H7 FR-35, FR-36, FR-39): proposing a decision, starting a
// discussion and replying, always as the token's person and through the same
// services as the app, so capabilities, notifications, activity and live
// updates are the app's. The router runs them inside runWithVia, which marks
// them "via API" with the token's name.

export type WriteContext = { requestId: string; idempotencyKey: string | null };

function personOf({ actor }: Scope): string {
  // Workspace tokens hold no write scope; this keeps it true if one ever did.
  if (actor.kind !== "person") throw new RestError("insufficient_scope", "Workspace tokens can only read.");
  return actor.userId;
}

// What the app's validator calls a field, in the API's words.
const DECISION_FIELD: Readonly<Record<string, string>> = { sourceDiscussionId: "discussionId", sourceCommentId: "replyId", templateFields: "fields" };

export async function proposeDecision(scope: Scope, body: z.infer<typeof restProposeDecisionBody>, context: WriteContext) {
  const userId = personOf(scope);
  const { discussionId, replyId, fields, ...rest } = body;
  const parsed = createDecisionInputSchema.safeParse({
    ...rest, workspaceId: scope.workspaceId, sourceDiscussionId: discussionId, sourceCommentId: replyId, templateFields: fields,
    idempotencyKey: context.idempotencyKey ? serviceKey(scope.actor.token.id, context.idempotencyKey) : randomUUID(),
  });
  if (!parsed.success) {
    const refused = invalidRequest(parsed.error, "body");
    throw new RestError(refused.code, refused.message, Object.fromEntries(Object.entries(refused.fields ?? {}).map(([name, message]) => {
      const [head = "", ...tail] = name.split(".");
      return [[DECISION_FIELD[head] ?? head, ...tail].join("."), message];
    })));
  }
  const created = await decisionService.create(userId, parsed.data);
  return getDecision(scope, created.id);
}

export async function createDiscussion(scope: Scope, body: z.infer<typeof restCreateDiscussionBody>, context: WriteContext) {
  const created = await discussionService.create(personOf(scope), { workspaceId: scope.workspaceId, ...body }, { requestId: context.requestId });
  const { replies: _replies, ...discussion } = await getDiscussion(scope, created.id, { limit: 1 });
  void _replies;
  return discussion;
}

export async function createReply(scope: Scope, discussionId: string, body: z.infer<typeof restCreateReplyBody>, context: WriteContext) {
  const created = await commentService.create(personOf(scope), { discussionId, body: body.body, parentCommentId: body.parentId }, { requestId: context.requestId });
  return getReply(scope, created.id);
}
