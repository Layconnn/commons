import type { NeedProvider } from "./home.service";

// "Needs you" items for pages (knowledge TDD, Background work; FRD FR-38):
// unread PAGE_MENTION and PAGE_COMMENT notifications as PAGE_MENTION items
// with pageId set, for pages the member can still read.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then there are none.
export const pageMentionNeeds: NeedProvider = async ({ userId }) => {
  void userId;
  return [];
};
