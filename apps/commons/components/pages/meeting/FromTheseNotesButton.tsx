"use client";

import { ClipboardList } from "lucide-react";

import type { PageMeta } from "@repo/validators/page";
import { usePagePanel } from "@/components/pages/SidePanel";
import { Button } from "@/components/ui/Button";

import { useMeetingItems } from "./useMeeting";

// The header's "From these notes" button (knowledge FRD, F14 step 3; FR-66):
// shown when the page has decision lines or action items, with how many are
// still open; opens the meeting panel, or closes it when it is the one open.
// Live: page.content refreshes the count as lines and to-dos are written.
export type FromTheseNotesButtonProps = { page: PageMeta; onOpen: () => void };

export function FromTheseNotesButton({ page, onOpen }: FromTheseNotesButtonProps) {
  const panels = usePagePanel();
  const usable = page.viewer.canRead && page.kind === "DOC" && !page.isTemplate;
  const items = useMeetingItems(page.id, usable);
  const open = panels.panel === "meeting";
  const data = items.data;
  if (!usable || !data || (!data.decisionLines.length && !data.actionItems.length)) return null;
  const waiting = data.decisionLines.filter((line) => !line.proposedDecisionId).length + data.actionItems.filter((item) => !item.checked).length;
  return <Button
    size="sm"
    variant={open ? "secondary" : "ghost"}
    aria-expanded={open}
    onClick={() => (open ? panels.close() : onOpen())}
    icon={<ClipboardList size={15} aria-hidden="true" />}
  >
    From these notes
    {waiting ? <><span aria-hidden="true" className="rounded-full bg-callout px-1.5 text-[11px] font-semibold text-brand-link">{waiting}</span><span className="sr-only">, {waiting} open</span></> : null}
  </Button>;
}
