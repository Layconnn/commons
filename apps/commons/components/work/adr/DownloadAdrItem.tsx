"use client";

import { Menu } from "@chakra-ui/react";
import { FileDown } from "lucide-react";

import { buttonClasses } from "@/components/ui/Button";
import { menuItemClasses } from "@/components/ui/overlay";
import { adrDownloadUrl } from "@/hooks/useAdr";
import { formatAdrNumber } from "@/lib/work/adr";

// Download as ADR in a decision's menu (work FRD, F16.1, FR-72):
// "0007-<slug>.md". A plain download link: the route checks membership and
// names the file, so nothing is fetched until it is chosen.
export type DownloadAdrItemProps = { workspaceId: string; decisionId: string; number: number | null; variant?: "menu" | "button" };

export function DownloadAdrItem({ workspaceId, decisionId, number, variant = "button" }: DownloadAdrItemProps) {
  if (!workspaceId || !number) return null;
  const href = adrDownloadUrl(decisionId);
  const hint = `Markdown file ${formatAdrNumber(number)}-….md`;
  if (variant === "menu") {
    return <Menu.Item value="download-adr" asChild unstyled className={`${menuItemClasses} cursor-pointer`}>
      <a href={href} download title={hint}><FileDown size={15} aria-hidden="true" /> Download as ADR</a>
    </Menu.Item>;
  }
  return <a href={href} download title={hint} className={buttonClasses({ variant: "secondary", size: "md" })}>
    <FileDown size={15} aria-hidden="true" /> Download as ADR
  </a>;
}
