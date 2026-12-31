import type { NeedProvider } from "./home.service";

// "Needs you" items for tasks (work FRD, FR-11): the member's open tasks due
// today or overdue in their time zone, as TASK items with taskId (and
// taskKey) set, ranked with the other due items by due date.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then there are none.
export const taskNeeds: NeedProvider = async ({ userId }) => {
  void userId;
  return [];
};
