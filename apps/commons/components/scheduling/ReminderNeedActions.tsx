"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { AlarmClock, Check, ChevronDown } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { useReminderActions } from "@/hooks/useScheduling";

import { schedulingError } from "./schedulingErrors";
import { formatWhen, snoozePresets, viewerTimeZone } from "./times";

// Done and Snooze on a Reminder item in "Needs you" (F12, FR-46). Done
// removes it for good; Snooze (20 minutes, 1 hour, tomorrow at 09:00) removes
// it until the new time, when it fires again.
export type ReminderNeedActionsProps = {
  reminderId: string;
  title: string;
};

export function ReminderNeedActions({ reminderId, title }: ReminderNeedActionsProps) {
  const { done, snooze } = useReminderActions();
  const [options, setOptions] = useState(() => snoozePresets(new Date(), viewerTimeZone()));
  const busy = done.isPending || snooze.isPending;
  const error = schedulingError(done.error ?? snooze.error, "That didn't work. Please try again.");
  return <>
    {error ? <p role="alert" className="mr-auto text-sm text-danger">{error}</p> : null}
    <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }} onOpenChange={(details) => { if (details.open) setOptions(snoozePresets(new Date(), viewerTimeZone())); }}>
      <Menu.Trigger asChild>
        <Button variant="ghost" disabled={busy} aria-label={`Snooze reminder: ${title}`} icon={<AlarmClock size={15} aria-hidden="true" />}>
          Snooze <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-52 p-1`}>
            {options.map((option) => <Menu.Item key={option.id} value={option.id} onSelect={() => snooze.mutate({ reminderId, until: option.at })} unstyled className={`${menuItemClasses} cursor-pointer justify-between`}>
              <span>{option.label}</span>
              <span className="text-xs text-text-muted">{formatWhen(option.at, viewerTimeZone())}</span>
            </Menu.Item>)}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
    <Button variant="ghost" aria-label={`Mark reminder done: ${title}`} disabled={busy} onClick={() => done.mutate({ reminderId })} icon={<Check size={15} aria-hidden="true" />}>Done</Button>
  </>;
}
