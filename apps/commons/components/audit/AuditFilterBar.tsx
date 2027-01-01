"use client";

import { CalendarDays, Layers, Plug, Search, UserRound, UsersRound, X, Zap } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ACTION_VIAS, AUDIT_LOG_AREA_KEYS, type ActionVia, type AuditFilterOptions, type AuditLogAreaKey } from "@repo/validators/enterprise";

import { ListboxMenu } from "@/components/work/tasks/ListboxMenu";
import { useDebounced } from "@/hooks/useDebounced";
import { actionLabel, activeAuditFilters, AREA_LABELS, AUDIT_WHEN, EMPTY_AUDIT_VIEW, VIA_LABELS, WHEN_LABELS, type AuditView, type AuditWhen } from "@/lib/enterprise/audit-filters";

// The audit log's filters (H7 FRD, F5.2, FR-28): people, team, area, actions
// (of the chosen area), item, how and dates. They combine; values within one
// filter are alternatives. Every change goes to the address.

const ANY = "__any__";
const STATUS_HINTS = { member: undefined, guest: "Guest", left: "Left" } as const;

const toggled = <T extends string>(values: readonly T[], value: T) => (values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
const summary = (values: readonly string[], name: (value: string) => string, all: string) =>
  !values.length ? all : values.length === 1 ? name(values[0]!) : `${name(values[0]!)} +${values.length - 1}`;

const dateClasses = "min-h-9 pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface px-2 text-sm text-text-primary !outline-none focus-visible:border-focus-ring";

export function AuditFilterBar({ view, options, onChange }: { view: AuditView; options: AuditFilterOptions | undefined; onChange: (view: AuditView) => void }) {
  const [text, setText] = useState(view.item ?? "");
  const debounced = useDebounced(text, 300);
  const set = (patch: Partial<AuditView>) => onChange({ ...view, ...patch });
  useEffect(() => {
    if (debounced.trim() !== (view.item ?? "")) set({ item: debounced.trim() || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const people = useMemo(() => (options?.people ?? []).map((person) => ({ value: person.id, label: person.label, hint: STATUS_HINTS[person.status] })), [options]);
  const personName = (id: string) => people.find((person) => person.value === id)?.label ?? "One person";
  const teams = options?.teams ?? [];
  const teamName = view.team ? `@${teams.find((team) => team.id === view.team)?.handle ?? "team"}` : "Any team";
  const actions = useMemo(() => [...new Set(view.area ? options?.actions[view.area] ?? [] : Object.values(options?.actions ?? {}).flat())]
    .map((action) => ({ value: action, label: actionLabel(action) }))
    .sort((a, b) => a.label.localeCompare(b.label)), [options, view.area]);

  const pickArea = (value: string) => {
    const area = value === ANY ? undefined : value as AuditLogAreaKey;
    // Actions of another area would match nothing.
    set({ area, actions: area ? view.actions.filter((action) => options?.actions[area].includes(action)) : view.actions });
  };
  const count = activeAuditFilters(view);

  return <div role="group" aria-label="Filters" className="flex min-w-0 flex-wrap items-center gap-2">
    <label className="inline-flex min-h-9 pointer-coarse:min-h-11 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-sm border border-control-border bg-surface pl-2.5 focus-within:border-focus-ring sm:max-w-[16rem]">
      <span className="sr-only">Filter by item</span>
      <Search size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
      <input type="search" value={text} onChange={(event) => setText(event.target.value)} placeholder="Filter by item" maxLength={200}
        className="min-h-9 pointer-coarse:min-h-11 w-full min-w-0 rounded-sm bg-transparent pr-2.5 text-sm text-text-primary placeholder:text-text-muted !outline-none" />
    </label>
    <ListboxMenu<string>
      label={`People filter: ${summary(view.people, personName, "Anyone")}`}
      value={null}
      multiple
      isSelected={(id) => view.people.includes(id)}
      options={people}
      filterPlaceholder="Find a person…"
      onChange={(id) => { if (view.people.includes(id) || view.people.length < 20) set({ people: toggled(view.people, id) }); }}
      highlighted={view.people.length > 0}
      trigger={<><UserRound size={14} aria-hidden="true" className="text-text-muted" /><span className="truncate">{summary(view.people, personName, "People")}</span></>}
    />
    {teams.length || view.team ? <ListboxMenu<string>
      label={`Team filter: ${teamName}`}
      value={view.team ?? ANY}
      options={[{ value: ANY, label: "Any team" }, ...teams.map((team) => ({ value: team.id, label: `@${team.handle}`, keywords: team.name, hint: team.name }))]}
      filterPlaceholder={teams.length > 8 ? "Find a team…" : undefined}
      onChange={(value) => set({ team: value === ANY ? undefined : value })}
      highlighted={Boolean(view.team)}
      trigger={<><UsersRound size={14} aria-hidden="true" className="text-text-muted" /><span className="truncate">{view.team ? teamName : "Team"}</span></>}
    /> : null}
    <ListboxMenu<string>
      label={`Area filter: ${view.area ? AREA_LABELS[view.area] : "Any area"}`}
      value={view.area ?? ANY}
      options={[{ value: ANY, label: "Any area" }, ...AUDIT_LOG_AREA_KEYS.map((area) => ({ value: area, label: AREA_LABELS[area] }))]}
      onChange={pickArea}
      highlighted={Boolean(view.area)}
      trigger={<><Layers size={14} aria-hidden="true" className="text-text-muted" /><span>{view.area ? AREA_LABELS[view.area] : "Area"}</span></>}
    />
    <ListboxMenu<string>
      label={`Action filter: ${summary(view.actions, actionLabel, "Any action")}`}
      value={null}
      multiple
      isSelected={(action) => view.actions.includes(action)}
      options={actions}
      filterPlaceholder="Find an action…"
      onChange={(action) => { if (view.actions.includes(action) || view.actions.length < 50) set({ actions: toggled(view.actions, action) }); }}
      highlighted={view.actions.length > 0}
      trigger={<><Zap size={14} aria-hidden="true" className="text-text-muted" /><span className="truncate">{summary(view.actions, actionLabel, "Action")}</span></>}
    />
    <ListboxMenu<ActionVia>
      label={`How filter: ${summary(view.via, (via) => VIA_LABELS[via as ActionVia], "Any way")}`}
      value={null}
      multiple
      isSelected={(via) => view.via.includes(via)}
      options={ACTION_VIAS.map((via) => ({ value: via, label: VIA_LABELS[via] }))}
      onChange={(via) => set({ via: toggled(view.via, via) })}
      highlighted={view.via.length > 0}
      trigger={<><Plug size={14} aria-hidden="true" className="text-text-muted" /><span>{summary(view.via, (via) => VIA_LABELS[via as ActionVia], "How")}</span></>}
    />
    <ListboxMenu<string>
      label={`Date filter: ${view.when ? WHEN_LABELS[view.when] : "Any time"}`}
      value={view.when ?? ANY}
      options={[{ value: ANY, label: "Any time" }, ...AUDIT_WHEN.map((when) => ({ value: when, label: WHEN_LABELS[when] }))]}
      onChange={(value) => set({ when: value === ANY ? undefined : value as AuditWhen, from: undefined, to: undefined })}
      highlighted={Boolean(view.when)}
      trigger={<><CalendarDays size={14} aria-hidden="true" className="text-text-muted" /><span>{view.when ? WHEN_LABELS[view.when] : "Date"}</span></>}
    />
    {view.when === "custom" ? <span className="inline-flex flex-wrap items-center gap-2 text-sm text-text-secondary">
      <input type="date" aria-label="From" value={view.from ?? ""} max={view.to} onChange={(event) => set({ from: event.target.value || undefined })} className={dateClasses} />
      to
      <input type="date" aria-label="To" value={view.to ?? ""} min={view.from} onChange={(event) => set({ to: event.target.value || undefined })} className={dateClasses} />
    </span> : null}
    {count ? <button type="button" onClick={() => { setText(""); onChange(EMPTY_AUDIT_VIEW); }} className="inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1 rounded-sm px-2 text-sm font-medium text-brand-link hover:bg-surface-hover">
      <X size={13} aria-hidden="true" />Clear {count === 1 ? "filter" : `${count} filters`}
    </button> : null}
  </div>;
}
