"use client";

// Done and Snooze on a Reminder item in "Needs you" (F12, FR-46).
// Cross-row stub (real time TDD, Client): row 7 replaces the body. Until then it renders nothing.
export type ReminderNeedActionsProps = {
  reminderId: string;
  title: string;
};

export function ReminderNeedActions(props: ReminderNeedActionsProps) {
  void props;
  return null;
}
