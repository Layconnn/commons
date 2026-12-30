"use client";

import { trpc } from "@/lib/trpc/api-client";

// Send later and reminders (real time FRD, F11, F12). Other tabs refresh
// through the schedule.changed and reminder.changed live rules; this tab
// refreshes on success.

export function useScheduledList() {
  return trpc.schedule.list.useQuery({ status: "ALL" });
}

export function useScheduledCount(enabled = true) {
  return trpc.schedule.count.useQuery(undefined, { enabled });
}

export function useScheduleActions() {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([utils.schedule.list.invalidate(), utils.schedule.count.invalidate()]);
  return {
    create: trpc.schedule.create.useMutation({ onSuccess: refresh }),
    edit: trpc.schedule.edit.useMutation({ onSuccess: refresh }),
    sendNow: trpc.schedule.sendNow.useMutation({ onSuccess: refresh }),
    cancel: trpc.schedule.cancel.useMutation({ onSuccess: refresh }),
  };
}

export function useReminderList() {
  return trpc.reminder.list.useQuery({ state: "ALL" });
}

export function useReminderActions() {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([utils.reminder.list.invalidate(), utils.home.needsYou.invalidate(), utils.notification.listForUser.invalidate()]);
  return {
    create: trpc.reminder.create.useMutation({ onSuccess: refresh }),
    edit: trpc.reminder.edit.useMutation({ onSuccess: refresh }),
    done: trpc.reminder.done.useMutation({ onSuccess: refresh }),
    snooze: trpc.reminder.snooze.useMutation({ onSuccess: refresh }),
    remove: trpc.reminder.delete.useMutation({ onSuccess: refresh }),
  };
}
