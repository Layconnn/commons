import type { NeedProvider } from "./home.service";

// "Needs you" items for action items (knowledge FRD, FR-69): open to-dos
// assigned to the member that are due today or overdue, or not yet seen, as
// PAGE_TASK items with pageId (and the task) set.
//
// Cross-row stub (row 1): row 11 replaces the body. Until then there are none.
export const pageTaskNeeds: NeedProvider = async ({ userId }) => {
  void userId;
  return [];
};
