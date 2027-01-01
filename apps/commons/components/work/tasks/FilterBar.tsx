"use client";

import { CalendarDays, FolderKanban, Scale, ListFilter, Repeat, Search, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { TASK_STATUSES, type TaskFilters, type TaskPriorityValue, type TaskStatusValue } from "@repo/validators/task";
import { TeamFilter } from "@/components/teams/TeamFilter";
import { useDebounced } from "@/hooks/useDebounced";
import { useDecisionOptions, useMemberOptions, useViewerId } from "@/hooks/useTask";
import { trpc } from "@/lib/trpc/api-client";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { PRIORITY_ORDER } from "@/lib/work/statuses";
import { activeFilterCount, DUE_FILTER_LABELS } from "@/lib/work/task-filters";

import { decisionName } from "./DecisionPicker";
import { ListboxMenu } from "./ListboxMenu";
import { PriorityIcon, StatusIcon } from "./TaskIcons";

// The Tasks page's filters (work FRD, F2.1, FR-5): status, assignee (with
// "Me" and "No one"), priority, decision (with "No decision"), project,
// cycle, due (overdue, this week, no date) and words of the title. Each is a
// listbox menu; the bar wraps on phones. Changes go straight to the address
// (and so to saved views, FR-7).

const ANY = "__any__";
const NONE = "none";

function toggle<T extends string>(values: T[] | undefined, value: T, order: readonly T[]): T[] | undefined {
  const next = values?.includes(value) ? values.filter((item) => item !== value) : [...(values ?? []), value];
  return next.length ? order.filter((item) => next.includes(item)) : undefined;
}

const summary = <T extends string>(values: T[] | undefined, labels: Record<T, string>, all: string) =>
  !values?.length ? all : values.length === 1 ? labels[values[0]!] : `${labels[values[0]!]} +${values.length - 1}`;

// Any decision, no decision, or one, searched on the server by number or words.
function DecisionFilter({ workspaceId, value, onChange }: { workspaceId: string; value: string | undefined; onChange: (value: string | undefined) => void }) {
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 200);
  const picked = value && value !== NONE ? value : null;
  const options = useDecisionOptions(workspaceId, debounced, true, picked);
  const named = useDecisionOptions(workspaceId, "", Boolean(picked), picked);
  const current = picked ? [...(options.data ?? []), ...(named.data ?? [])].find((decision) => decision.id === picked) : undefined;
  const label = !value ? "Any decision" : value === NONE ? "No decision" : current ? decisionName(current) : "One decision";
  return <ListboxMenu<string>
    label={`Decision filter: ${label}`}
    value={value ?? ANY}
    options={[{ value: ANY, label: "Any decision" }, { value: NONE, label: "No decision" }, ...(options.data ?? []).map((decision) => ({ value: decision.id, label: decisionName(decision) }))]}
    onQueryChange={setQuery}
    filterPlaceholder="Search by number or question…"
    onChange={(next) => onChange(next === ANY ? undefined : next)}
    highlighted={Boolean(value)}
    className="max-w-[16rem]"
    trigger={<><Scale size={14} aria-hidden="true" className="text-text-muted" /><span className="truncate">{value ? label : "Decision"}</span></>}
  />;
}

export function FilterBar({ workspaceId, filters, onChange }: { workspaceId: string; filters: TaskFilters; onChange: (filters: TaskFilters) => void }) {
  const members = useMemberOptions(workspaceId);
  const viewerId = useViewerId();
  // Projects arrive with H5 row 5; until then the filter offers "No project" only.
  const projects = trpc.project.list.useQuery({ workspaceId }, { retry: false, staleTime: 60_000 });
  const [text, setText] = useState(filters.query ?? "");
  const debounced = useDebounced(text, 300);
  const set = (patch: Partial<TaskFilters>) => {
    const next: TaskFilters = { ...filters, ...patch };
    for (const key of Object.keys(next) as (keyof TaskFilters)[]) if (next[key] === undefined) delete next[key];
    onChange(next);
  };
  useEffect(() => {
    if ((debounced.trim() || undefined) !== (filters.query || undefined)) set({ query: debounced.trim() || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const people = useMemo(() => (members.data?.items ?? []).map((member) => ({ value: member.userId, label: member.user.name?.trim() || member.user.username, keywords: member.user.username }))
    .filter((person) => person.value !== viewerId)
    .sort((a, b) => a.label.localeCompare(b.label)), [members.data, viewerId]);
  const assigneeOptions = [{ value: ANY, label: "Anyone" }, { value: "me", label: "Me" }, { value: NONE, label: "No one" }, ...people];
  const assigneeLabel = assigneeOptions.find((option) => option.value === (filters.assignee ?? ANY))?.label ?? "A member";
  const projectOptions = [{ value: ANY, label: "Any project" }, { value: NONE, label: "No project" }, ...(projects.data ?? []).map((project) => ({ value: project.id, label: `${project.icon ? `${project.icon} ` : ""}${project.name}` }))];
  const projectLabel = projectOptions.find((option) => option.value === (filters.project ?? ANY))?.label ?? "A project";
  const cycleOptions = [{ value: ANY, label: "Any cycle" }, { value: "current", label: "Current cycle" }, { value: NONE, label: "No cycle" }];
  const cycleLabel = cycleOptions.find((option) => option.value === (filters.cycle ?? ANY))?.label ?? "A cycle";
  const dueOptions = [{ value: ANY, label: "Any due date" }, ...(Object.keys(DUE_FILTER_LABELS) as (keyof typeof DUE_FILTER_LABELS)[]).map((value) => ({ value, label: DUE_FILTER_LABELS[value] }))];
  const count = activeFilterCount(filters);

  return <div role="group" aria-label="Filters" className="flex min-w-0 flex-wrap items-center gap-2">
    <label className="inline-flex min-h-8 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-lg border border-border-subtle bg-surface pl-2.5 focus-within:border-focus-ring sm:max-w-[16rem]">
      <span className="sr-only">Filter by title</span>
      <Search size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
      <input
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Filter by title"
        maxLength={200}
        className="min-h-8 w-full min-w-0 rounded-lg bg-transparent pr-2.5 text-[0.8125rem] text-text-primary placeholder:text-text-muted !outline-none"
      />
    </label>
    <ListboxMenu<TaskStatusValue>
        label={`Status filter: ${summary(filters.statuses, STATUS_LABELS, "Any status")}`}
        value={null}
        multiple
        isSelected={(value) => Boolean(filters.statuses?.includes(value))}
        options={TASK_STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status], icon: <StatusIcon status={status} /> }))}
        onChange={(status) => set({ statuses: toggle(filters.statuses, status, TASK_STATUSES) })}
        highlighted={Boolean(filters.statuses?.length)}
        trigger={<><ListFilter size={14} aria-hidden="true" className="text-text-muted" /><span>{summary(filters.statuses, STATUS_LABELS, "Status")}</span></>}
      />
    <ListboxMenu<string>
      label={`Assignee filter: ${assigneeLabel}`}
      value={filters.assignee ?? ANY}
      options={assigneeOptions}
      filterPlaceholder="Find a member…"
      onChange={(value) => set({ assignee: value === ANY ? undefined : value })}
      highlighted={Boolean(filters.assignee)}
      trigger={<><UserRound size={14} aria-hidden="true" className="text-text-muted" /><span>{filters.assignee ? assigneeLabel : "Assignee"}</span></>}
    />
    <ListboxMenu<TaskPriorityValue>
      label={`Priority filter: ${summary(filters.priorities, PRIORITY_LABELS, "Any priority")}`}
      value={null}
      multiple
      isSelected={(value) => Boolean(filters.priorities?.includes(value))}
      options={PRIORITY_ORDER.map((priority) => ({ value: priority, label: PRIORITY_LABELS[priority], icon: <PriorityIcon priority={priority} /> }))}
      onChange={(priority) => set({ priorities: toggle(filters.priorities, priority, PRIORITY_ORDER) })}
      highlighted={Boolean(filters.priorities?.length)}
      trigger={<><PriorityIcon priority={filters.priorities?.[0] ?? "HIGH"} size={14} /><span>{summary(filters.priorities, PRIORITY_LABELS, "Priority")}</span></>}
    />
    <DecisionFilter workspaceId={workspaceId} value={filters.decision} onChange={(decision) => set({ decision })} />
    <ListboxMenu<string>
      label={`Project filter: ${projectLabel}`}
      value={filters.project ?? ANY}
      options={projectOptions}
      filterPlaceholder={projectOptions.length > 8 ? "Find a project…" : undefined}
      onChange={(value) => set({ project: value === ANY ? undefined : value })}
      highlighted={Boolean(filters.project)}
      trigger={<><FolderKanban size={14} aria-hidden="true" className="text-text-muted" /><span>{filters.project ? projectLabel : "Project"}</span></>}
    />
    <ListboxMenu<string>
      label={`Cycle filter: ${cycleLabel}`}
      value={filters.cycle ?? ANY}
      options={cycleOptions}
      onChange={(value) => set({ cycle: value === ANY ? undefined : value })}
      highlighted={Boolean(filters.cycle)}
      trigger={<><Repeat size={14} aria-hidden="true" className="text-text-muted" /><span>{filters.cycle ? cycleLabel : "Cycle"}</span></>}
    />
    <ListboxMenu<string>
      label={`Due filter: ${filters.due ? DUE_FILTER_LABELS[filters.due] : "Any due date"}`}
      value={filters.due ?? ANY}
      options={dueOptions}
      onChange={(value) => set({ due: value === ANY ? undefined : (value as TaskFilters["due"]) })}
      highlighted={Boolean(filters.due)}
      trigger={<><CalendarDays size={14} aria-hidden="true" className="text-text-muted" /><span>{filters.due ? DUE_FILTER_LABELS[filters.due] : "Due"}</span></>}
    />
    {/* H7 slots (task filters): enterprise rows fill their own component's body. */}
    <TeamFilter workspaceId={workspaceId} value={filters.team} onChange={(team) => set({ team })} variant="tasks" />
    {/* /H7 slots */}
    {count ? <button type="button" onClick={() => { setText(""); onChange({}); }} className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-[0.8125rem] font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
      <X size={13} aria-hidden="true" />Clear {count === 1 ? "filter" : `${count} filters`}
    </button> : null}
  </div>;
}
