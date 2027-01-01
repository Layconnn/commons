"use client";

import { Check, CircleDashed, X } from "lucide-react";

import type { CapabilityExplain } from "@repo/validators/enterprise";

import { CAPABILITY_BY_KEY } from "@/lib/enterprise/capabilities";
import { ANSWER_LABELS, answerOf, reasonText, type Answer } from "./reasons";

const ICONS: Record<Answer, typeof Check> = { yes: Check, some: CircleDashed, no: X };
const TONES: Record<Answer, string> = {
  yes: "bg-status-decided text-on-status-decided",
  some: "bg-status-proposal text-on-status-proposal",
  no: "bg-surface-active text-text-muted",
};

// One person's capabilities: yes or no, and why (H7 FR-19). Shared by "What
// can this person do?" and "Your permissions". The answer is always a word.
export function CapabilityList({ data, label }: { data: CapabilityExplain; label: string }) {
  // Two columns where there is room for them.
  return <div className="@container min-w-0"><ul aria-label={label} className="m-0 list-none p-0 @2xl:columns-2 @2xl:gap-8">
    {data.capabilities.map((row) => {
      const answer = answerOf(row);
      const Icon = ICONS[answer];
      return <li key={row.capability} className="flex min-w-0 break-inside-avoid items-start gap-3 border-t border-border py-2.5 first:border-t-0">
        <span aria-hidden="true" className={`mt-px grid size-5 shrink-0 place-items-center rounded-sm ${TONES[answer]}`}><Icon size={12} strokeWidth={2.5} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-text-primary">{CAPABILITY_BY_KEY[row.capability].label}</span>
          <span className="block wrap-anywhere text-xs leading-5 text-text-muted">{row.reasons.map(reasonText).join(" · ")}</span>
        </span>
        <span className={`shrink-0 text-xs font-medium ${answer === "no" ? "text-text-muted" : "text-text-primary"}`}>{ANSWER_LABELS[answer]}</span>
      </li>;
    })}
  </ul></div>;
}
