import type { ProjectStatusValue } from "@repo/validators/project";
import type { StatusTone } from "@/components/ui/Canopy";

// Shared bits of the project screens (work FRD, F8): status tones (always
// shown with their label, NFR-5), dates and progress.

export const PROJECT_STATUS_TONES: Record<ProjectStatusValue, StatusTone> = {
  PLANNED: "neutral",
  ACTIVE: "decided",
  PAUSED: "attention",
  COMPLETED: "proposal",
  CANCELED: "replaced",
};

export const fieldClasses = "min-h-9 pointer-coarse:min-h-11 w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 text-sm text-text-primary disabled:opacity-60";

const dayFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// Target dates are calendar days stored at 00:00 UTC.
export function formatDay(value: Date | string | null): string | null {
  return value ? dayFormat.format(new Date(value)) : null;
}

export function dayInputValue(value: Date | string | null): string {
  return value ? new Date(value).toISOString().slice(0, 10) : "";
}

// "12 of 20 tasks" (F8.1); Done over everything not Canceled (FR-30).
export function progressLabel(progress: { done: number; total: number }): string {
  if (!progress.total) return "No tasks yet";
  return `${progress.done} of ${progress.total} ${progress.total === 1 ? "task" : "tasks"}`;
}

export function progressPercent(progress: { done: number; total: number }): number {
  return progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
}

// Past its target date and not finished.
export function isLate(project: { status: ProjectStatusValue; targetDate: Date | string | null }, now = new Date()): boolean {
  if (!project.targetDate || project.status === "COMPLETED" || project.status === "CANCELED") return false;
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  return new Date(project.targetDate).getTime() < today.getTime();
}
