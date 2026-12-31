import type { NotificationJobData } from "../../queue/notification.queue";
import type { PageMentionsEvent } from "./events";

// PAGE_MENTION for new mentions in a page's content (knowledge FRD, FR-17):
// one per block and member who can read the page, never the editor, never
// for private pages; dedupe page-mention:<pageId>:<blockId>:<userId>.
//
// Cross-row stub (row 1): row 3 replaces the body. Until then nobody hears.
export async function planPageMentions(event: PageMentionsEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
