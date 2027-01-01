"use client";

import { Menu } from "@chakra-ui/react";
import { Sparkles } from "lucide-react";
import Link from "next/link";

import type { AskScopeKind } from "@repo/validators/intelligence";

import { useAiState } from "@/components/intelligence/useAiState";
import { buttonClasses } from "@/components/ui/Button";
import { menuItemClasses } from "@/components/ui/overlay";

import { ASK_SCOPE_ACTIONS, askHref } from "./askSession";

// "Ask about this decision / page / channel" (H6 FRD, F4.1, FR-25, FR-26):
// opens Ask with the scope filled. variant "menu" is a menu item; "button"
// a header button. Absent when the member hides AI features (FR-4); any other
// state is explained on the Ask page itself (FR-1).
export function AskScopeItem({ workspaceId, kind, id, label, variant = "menu" }: {
  workspaceId: string;
  kind: AskScopeKind;
  id: string;
  // The scope's name for the chip ("Use Postgres for search", "#product").
  label?: string;
  variant?: "menu" | "button";
}) {
  const ai = useAiState(workspaceId);
  if (!workspaceId || !id || ai.data?.state === "hidden") return null;
  const text = ASK_SCOPE_ACTIONS[kind];
  const href = askHref(workspaceId, { scope: { kind, id }, label });
  if (variant === "menu") {
    return <Menu.Item value={`ask-${kind}`} asChild unstyled className={`${menuItemClasses} cursor-pointer`}>
      <Link href={href}><Sparkles size={15} aria-hidden="true" /> {text}</Link>
    </Menu.Item>;
  }
  // On phones the header keeps the icon; the name stays for screen readers.
  return <Link href={href} title={text} className={buttonClasses({ variant: "secondary", size: "md" })}>
    <Sparkles size={15} aria-hidden="true" /><span className="max-sm:sr-only">{text}</span>
  </Link>;
}
