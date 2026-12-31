"use client";

import { History } from "lucide-react";

import type { PageMeta } from "@repo/validators/page";
import { usePagePanel } from "@/components/pages/SidePanel";
import { Button } from "@/components/ui/Button";

// The header's History button (knowledge FRD, F10, FR-39 to FR-42): opens the
// history panel, or closes it when it is the one open. Every reader can see
// a page's history (FRD Permissions).
export type HistoryButtonProps = { page: PageMeta; onOpen: () => void };

export function HistoryButton({ page, onOpen }: HistoryButtonProps) {
  const panels = usePagePanel();
  const open = panels.panel === "history";
  if (!page.viewer.canRead) return null;
  return <Button
    size="sm"
    variant={open ? "secondary" : "ghost"}
    aria-expanded={open}
    onClick={() => (open ? panels.close() : onOpen())}
    icon={<History size={15} aria-hidden="true" />}
  >
    History
  </Button>;
}
