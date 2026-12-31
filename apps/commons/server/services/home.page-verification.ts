import type { NeedProvider } from "./home.service";

// "Needs you" items for verified pages (knowledge FRD, FR-60, FR-63): pages
// the member owns that expire within 7 days or have expired, as PAGE_REVIEW
// items with pageId set (and, for managers, pages that need an owner).
//
// Cross-row stub (row 1): row 10 replaces the body. Until then there are none.
export const verificationNeeds: NeedProvider = async ({ userId }) => {
  void userId;
  return [];
};
