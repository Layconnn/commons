"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { BadgeCheck, ChevronDown } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { usePageVerifyActions } from "@/hooks/usePageVerify";
import { formatDay } from "@/lib/pages/labels";
import { VERIFY_PRESETS } from "@/lib/pages/verification";

import { verifyError } from "./verifyUI";

// "Needs you" actions on a page to review (knowledge FRD, FR-60, FR-62):
// verify it again for a preset period without leaving Home ("Open page" sits
// beside it for a closer look or a chosen date). The item leaves once the
// new date is outside the review window (home.needsYou refetches here, and in
// other tabs through page.changed).
export type VerifyNeedActionsProps = { pageId: string; title: string };

export function VerifyNeedActions({ pageId, title }: VerifyNeedActionsProps) {
  const { verify } = usePageVerifyActions(pageId);
  const [announcement, setAnnouncement] = useState("");
  const error = verifyError(verify.error);
  return <>
    {error ? <p role="alert" className="m-0 mr-auto text-sm text-danger">{error}</p> : null}
    <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
    <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
      <Menu.Trigger asChild>
        <Button variant="ghost" disabled={verify.isPending} aria-label={`Verify again: ${title}`} icon={<BadgeCheck size={15} aria-hidden="true" />}>
          {verify.isPending ? "Verifying…" : "Verify again"} <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-52 p-1`}>
            {VERIFY_PRESETS.map((preset) => <Menu.Item
              key={preset.days}
              value={`days-${preset.days}`}
              onSelect={() => verify.mutate({ pageId, days: preset.days }, { onSuccess: (result) => setAnnouncement(`${title} is verified until ${formatDay(result.verifiedUntil)}.`) })}
              unstyled
              className={`${menuItemClasses} cursor-pointer`}
            >
              For {preset.label}
            </Menu.Item>)}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  </>;
}
