"use client";

import { Bot, CircleDot, GitPullRequest, Sparkles } from "lucide-react";

import type { TaskHistoryItem } from "@repo/validators/task";
import { timeAgo } from "@/components/activity/RecentActivity";
import { historySentence } from "@/lib/work/history";

// One history line in a task's activity (work FRD, F3.4, FR-16): the actor
// ("Commons automation · <rule>" for rules, "GitHub" for webhook links,
// "Commons" for the sweep), what changed from and to, and when. History is
// never edited, so there are no actions here.

const ICONS = { member: CircleDot, rule: Bot, github: GitPullRequest, system: Sparkles } as const;

export function TaskHistoryLine({ item }: { item: TaskHistoryItem }) {
  const Icon = ICONS[item.actor.kind];
  const at = new Date(item.at);
  return <li className="relative flex min-w-0 items-start gap-3 py-0.5 text-[0.8125rem] leading-6 text-text-secondary">
    <span aria-hidden="true" className="relative z-[1] grid size-8 shrink-0 place-items-center">
      <span className="grid size-6 place-items-center rounded-full border border-border-subtle bg-surface text-text-muted"><Icon size={12} /></span>
    </span>
    <p className="min-w-0 flex-1 pt-1 wrap-anywhere">
      <span className="font-semibold text-text-primary">{item.actor.label}</span>{" "}
      {historySentence(item)}
      <span aria-hidden="true" className="text-text-muted"> · </span>
      <time dateTime={at.toISOString()} title={at.toLocaleString("en")} className="text-text-muted">{timeAgo(at)}</time>
    </p>
  </li>;
}
