import type { NotificationJobData } from "../../queue/notification.queue";
import type { PageCommentEvent } from "./events";

// PAGE_COMMENT for the page owner and the thread's earlier participants (one
// per thread until read; dedupe page-comment:<threadId>:<recipient>:<n>), and
// PAGE_MENTION for members mentioned in the comment who can read the page
// (knowledge FRD, FR-38). Never the author.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then nobody hears.
export async function planPageComment(event: PageCommentEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
