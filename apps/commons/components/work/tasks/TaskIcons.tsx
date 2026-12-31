"use client";

import { Circle, CircleCheck, CircleDashed, CircleDot, CircleEllipsis, CircleX, Minus, SignalHigh, SignalLow, SignalMedium, Siren, type LucideIcon } from "lucide-react";

import type { TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";

// Status and priority icons (work FRD, "States and copy"; NFR-5). An icon is
// always decorative: its words sit beside it, or in its accessible name.

const STATUS: Record<TaskStatusValue, { icon: LucideIcon; tone: string }> = {
  BACKLOG: { icon: CircleDashed, tone: "text-text-muted" },
  TODO: { icon: Circle, tone: "text-text-secondary" },
  IN_PROGRESS: { icon: CircleDot, tone: "text-attention-text" },
  IN_REVIEW: { icon: CircleEllipsis, tone: "text-brand-link" },
  DONE: { icon: CircleCheck, tone: "text-success" },
  CANCELED: { icon: CircleX, tone: "text-text-muted" },
};

const PRIORITY: Record<TaskPriorityValue, { icon: LucideIcon; tone: string }> = {
  NONE: { icon: Minus, tone: "text-text-muted" },
  URGENT: { icon: Siren, tone: "text-danger" },
  HIGH: { icon: SignalHigh, tone: "text-text-primary" },
  MEDIUM: { icon: SignalMedium, tone: "text-text-secondary" },
  LOW: { icon: SignalLow, tone: "text-text-muted" },
};

export function StatusIcon({ status, size = 15 }: { status: TaskStatusValue; size?: number }) {
  const { icon: Icon, tone } = STATUS[status];
  return <Icon size={size} aria-hidden="true" className={`shrink-0 ${tone}`} strokeWidth={2} />;
}

export function PriorityIcon({ priority, size = 15 }: { priority: TaskPriorityValue; size?: number }) {
  const { icon: Icon, tone } = PRIORITY[priority];
  return <Icon size={size} aria-hidden="true" className={`shrink-0 ${tone}`} strokeWidth={2} />;
}
