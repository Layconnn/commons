import { z } from "zod";

const id = z.string().cuid();

// Open questions (signature depth FRD, FR-4 to FR-8). A question is a comment
// marked by its author or a manager; it is answered by a reply in the same
// discussion or by a decision promoted from it.

export const markQuestionInputSchema = z.object({
  workspaceId: id,
  commentId: id,
});

export const answerQuestionInputSchema = z.object({
  workspaceId: id,
  // The comment that asked.
  questionCommentId: id,
  // A reply in the same discussion that answers it.
  answerCommentId: id,
});

export const reopenQuestionInputSchema = z.object({
  workspaceId: id,
  commentId: id,
});

export const QUESTION_LIST_STATES = ["open", "answered", "all"] as const;

export const listQuestionsByDiscussionInputSchema = z.object({
  workspaceId: id,
  discussionId: id,
  state: z.enum(QUESTION_LIST_STATES).default("all"),
});

export const openQuestionCountInputSchema = z.object({
  workspaceId: id,
});

export type MarkQuestionInput = z.infer<typeof markQuestionInputSchema>;
export type AnswerQuestionInput = z.infer<typeof answerQuestionInputSchema>;
export type ReopenQuestionInput = z.infer<typeof reopenQuestionInputSchema>;
export type ListQuestionsByDiscussionInput = z.infer<typeof listQuestionsByDiscussionInputSchema>;
export type OpenQuestionCountInput = z.infer<typeof openQuestionCountInputSchema>;
