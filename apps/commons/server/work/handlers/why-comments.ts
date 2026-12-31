import type { WorkEventRecord } from "../events";

// "Why is this here?" pull request comments (work FRD, FR-59; TDD, Why is
// this here?): on LINKS_CHANGED and on status changes of linked decisions,
// when the connection has comments on, create or update the App's one
// comment on the pull request, at most once a minute.
//
// Cross-row stub (row 1): row 8 replaces the body. Until then it does nothing.
export async function whyCommentHandler(event: WorkEventRecord): Promise<void> {
  void event;
}
