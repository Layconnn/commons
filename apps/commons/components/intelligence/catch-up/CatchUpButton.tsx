"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { History } from "lucide-react";

import { railRow } from "@/components/shell/rail";

// Catch me up in the workspace navigation (H6 FRD, F3.1, FR-24). A plain
// link: What changed needs no AI, so it shows whatever the AI state. Styled
// as the side menu's other rows.
export function CatchUpButton({ workspaceId, collapsed = false, onNavigate }: { workspaceId: string; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const href = `/workspace/${workspaceId}/catch-up`;
  const active = pathname.startsWith(href);
  return (
    <Link
      href={href}
      aria-label={collapsed ? "Catch me up" : undefined}
      aria-current={active ? "page" : undefined}
      title={collapsed ? "Catch me up" : undefined}
      onClick={onNavigate}
      className={railRow({ active, collapsed })}
    >
      {collapsed ? <History aria-hidden="true" className="size-4" strokeWidth={1.7} /> : <span className="truncate">Catch me up</span>}
    </Link>
  );
}
