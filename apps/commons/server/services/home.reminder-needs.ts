import type { NeedProvider } from "./home.service";

// "Needs you" items for reminders (real time FRD, F12, FR-46): fired, not done
// reminders as REMINDER items with reminderId set, until Done or Snooze.
//
// Cross-row stub (row 1): row 7 replaces the body. Until then it adds nothing.
export const reminderNeeds: NeedProvider = async (context) => {
  void context;
  return [];
};
