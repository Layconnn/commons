"use client";

import { AlertTriangle, ArrowDown, ArrowUp, Bot, LayoutTemplate, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";

import type { AutomationTemplate, AutomationView, RuleDefinition } from "@repo/validators/automation";
import { timeAgo } from "@/components/activity/RecentActivity";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { EMPTY_COPY, ERROR_COPY } from "@/lib/work/labels";
import { FAILURE_STREAK_OFF } from "@/lib/work/limits";
import { actionPhrase, conditionPhrase, summarizeRule } from "@/lib/work/rule-summary";
import { trpc } from "@/lib/trpc/api-client";

import { iconButtonClasses } from "./ConditionRow";
import { RuleBuilder } from "./RuleBuilder";
import { RuleLog } from "./RuleLog";
import { TemplateGallery } from "./TemplateGallery";
import { useRuleOptions } from "./useRuleOptions";

// The Automations page (work FRD, F15, FR-61 to FR-69): the workspace's
// rules in run order, each with its plain-language summary, on or off, last
// run and runs in the last 30 days; the chosen rule (?rule=<id>, which the
// activity feed and managers' notices link to) beside the list with its
// sentence and its log. Managers create (New rule, From a template), edit,
// reorder, turn on and off and delete; everyone else reads. Full width: list
// and detail side by side on wide screens, stacked on phones.
//
// Live: automation.changed refetches automation.list, automation.get and
// automation.runs (lib/live/rules.ts), so another manager's edit or a rule
// run shows at once, keeping the open builder's draft.

type Editing = { mode: "new"; template?: RuleDefinition } | { mode: "edit"; rule: AutomationView } | null;

const MANAGER_ROLES = new Set(["OWNER", "ADMIN"]);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function isTurnedOff(rule: Pick<AutomationView, "enabled" | "failureStreak" | "lastError">): boolean {
  return !rule.enabled && rule.failureStreak >= FAILURE_STREAK_OFF && Boolean(rule.lastError);
}

function lastRunLabel(rule: Pick<AutomationView, "lastRunAt">): string {
  return rule.lastRunAt ? `Last ran ${timeAgo(rule.lastRunAt)}` : "Hasn't run yet";
}

export function RuleSwitch({ rule, workspaceId, disabled }: { rule: AutomationView; workspaceId: string; disabled?: boolean }) {
  const utils = trpc.useUtils();
  const [error, setError] = useState<string | null>(null);
  const setEnabled = trpc.automation.setEnabled.useMutation({
    onSuccess: () => {
      setError(null);
      void utils.automation.list.invalidate({ workspaceId });
      void utils.automation.get.invalidate({ workspaceId, automationId: rule.id });
    },
    onError: (failure) => setError(failure.message),
  });
  const on = setEnabled.isPending ? !rule.enabled : rule.enabled;
  return <span className="inline-flex flex-col items-end gap-1">
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${rule.name} on`}
      disabled={disabled || setEnabled.isPending}
      onClick={() => setEnabled.mutate({ workspaceId, automationId: rule.id, enabled: !rule.enabled })}
      className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 ${on ? "border-transparent bg-brand-action" : "border-control-border bg-surface-active"}`}
    >
      <span aria-hidden="true" className={`absolute left-0.5 size-[18px] rounded-full bg-surface shadow-card transition-transform duration-150 motion-reduce:transition-none ${on ? "translate-x-4" : "translate-x-0"}`} />
    </button>
    {error ? <span role="status" className="max-w-56 text-right text-xs text-danger">{error}</span> : null}
  </span>;
}

function RuleCard({ rule, index, count, selected, workspaceId, canManage, onSelect, onMove }: {
  rule: AutomationView;
  index: number;
  count: number;
  selected: boolean;
  workspaceId: string;
  canManage: boolean;
  onSelect: () => void;
  onMove: (delta: -1 | 1) => void;
}) {
  const attention = rule.problems.length > 0 || isTurnedOff(rule);
  return <article
    aria-label={rule.name}
    className={`canopy-row flex min-w-0 gap-3 rounded-[12px] border p-3.5 transition-colors sm:p-4 ${selected ? "border-focus-ring bg-surface-active" : "border-border-subtle bg-surface hover:bg-surface-hover"}`}
  >
    <span aria-hidden="true" className="mt-0.5 hidden w-5 shrink-0 font-mono text-xs text-text-muted sm:block">{index + 1}</span>
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <h3 className="m-0 min-w-0 text-sm font-semibold leading-5">
        <button type="button" onClick={onSelect} aria-current={selected ? "true" : undefined} className="max-w-full truncate text-left text-text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
          {rule.name}
        </button>
      </h3>
      <p className="m-0 line-clamp-2 text-xs leading-5 text-text-secondary">{rule.summary}</p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
        <StatusPill tone={rule.enabled ? "decided" : "neutral"}>{rule.enabled ? "On" : "Off"}</StatusPill>
        <span>{lastRunLabel(rule)}</span>
        <span aria-hidden="true">·</span>
        <span>{rule.runs30d} {rule.runs30d === 1 ? "run" : "runs"} in 30 days</span>
        {attention ? <span className="inline-flex items-center gap-1 font-medium text-attention-text"><AlertTriangle size={13} aria-hidden="true" />{isTurnedOff(rule) ? "Turned off after failures" : "Needs a fix"}</span> : null}
      </div>
    </div>
    {canManage ? <div className="flex shrink-0 flex-col items-end gap-2">
      <RuleSwitch rule={rule} workspaceId={workspaceId} />
      <div className="flex items-center">
        <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Move ${rule.name} up`} className={iconButtonClasses}><ArrowUp size={15} aria-hidden="true" /></button>
        <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label={`Move ${rule.name} down`} className={iconButtonClasses}><ArrowDown size={15} aria-hidden="true" /></button>
      </div>
    </div> : null}
  </article>;
}

function DeleteRuleDialog({ rule, workspaceId, onClose, onDeleted }: { rule: AutomationView; workspaceId: string; onClose: () => void; onDeleted: () => void }) {
  const utils = trpc.useUtils();
  const remove = trpc.automation.delete.useMutation({
    onSuccess: () => {
      void utils.automation.list.invalidate({ workspaceId });
      onDeleted();
      onClose();
    },
  });
  return <Modal title="Delete this rule?" description={<>&ldquo;{rule.name}&rdquo; stops running and its log is deleted. Changes it already made stay.</>} onClose={onClose} busy={remove.isPending}>
    {remove.error ? <p role="alert" className="m-0 mb-3 text-sm text-danger">{remove.error.message}</p> : null}
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" onClick={onClose} disabled={remove.isPending}>Cancel</Button>
      <Button variant="danger" icon={<Trash2 size={15} aria-hidden="true" />} disabled={remove.isPending} onClick={() => remove.mutate({ workspaceId, automationId: rule.id })}>{remove.isPending ? "Deleting…" : "Delete rule"}</Button>
    </div>
  </Modal>;
}

type DetailTab = "rule" | "log";

function RuleDetail({ rule, workspaceId, canManage, onEdit, onDelete }: { rule: AutomationView; workspaceId: string; canManage: boolean; onEdit: () => void; onDelete: () => void }) {
  const id = useId();
  const [tab, setTab] = useState<DetailTab>("rule");
  const { names } = useRuleOptions(workspaceId);
  const conditions = rule.conditions.map((condition) => conditionPhrase(condition, names)).filter((phrase): phrase is string => Boolean(phrase));
  // "A task's status changes from Todo to In review": the trigger with its from and to.
  const when = summarizeRule({ trigger: rule.trigger, conditions: rule.conditions.filter((condition) => condition.type === "statusChange"), actions: [] }).replace(/^When /, "").replace(/\.$/, "");
  return <section aria-labelledby={`${id}-title`} className="canopy-rise flex min-w-0 flex-col gap-5 rounded-[14px] border border-border-subtle bg-surface p-4 shadow-card sm:p-6">
    <header className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="type-canopy-label m-0 text-[0.6875rem]">Rule</p>
        <h2 id={`${id}-title`} className="m-0 mt-1 text-lg font-semibold leading-7 text-text-primary wrap-anywhere">{rule.name}</h2>
        <p className="m-0 mt-1 text-xs text-text-muted">Created by {rule.createdBy} · {lastRunLabel(rule)} · {rule.runs30d} {rule.runs30d === 1 ? "run" : "runs"} in 30 days</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? <>
          <RuleSwitch rule={rule} workspaceId={workspaceId} />
          <Button size="sm" variant="secondary" icon={<Pencil size={14} aria-hidden="true" />} onClick={onEdit}>Edit</Button>
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} aria-hidden="true" />} onClick={onDelete} aria-label={`Delete ${rule.name}`}>Delete</Button>
        </> : <StatusPill tone={rule.enabled ? "decided" : "neutral"}>{rule.enabled ? "On" : "Off"}</StatusPill>}
      </div>
    </header>

    {isTurnedOff(rule) ? <p className="m-0 flex items-start gap-2 rounded-[10px] bg-attention-soft px-3 py-2.5 text-sm leading-6 text-attention-text">
      <AlertTriangle size={16} aria-hidden="true" className="mt-1 shrink-0" />
      <span>{ERROR_COPY.ruleOff((rule.lastError ?? "").replace(/\.$/, ""))}</span>
    </p> : null}
    {rule.problems.length ? <div className="rounded-[10px] bg-attention-soft px-3 py-2.5 text-sm leading-6 text-attention-text">
      <p className="m-0 flex items-center gap-2 font-medium"><AlertTriangle size={16} aria-hidden="true" />This rule needs a fix{canManage ? "" : " from an owner or admin"}</p>
      <ul className="m-0 mt-1 list-disc pl-8">{rule.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
    </div> : null}

    <p className="m-0 rounded-[12px] border border-callout-line bg-callout px-4 py-3 text-sm leading-6 text-text-primary">{rule.summary}</p>

    <SegmentedControl<DetailTab> label="Rule view" value={tab} onChange={setTab} options={[{ value: "rule", label: "Rule" }, { value: "log", label: "Log" }]} />
    {tab === "rule" ? <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-[5rem_minmax(0,1fr)]">
      <dt className="type-canopy-label pt-0.5 text-xs">When</dt>
      <dd className="m-0 text-text-primary">{capital(when)}</dd>
      <dt className="type-canopy-label pt-0.5 text-xs">If</dt>
      <dd className="m-0 text-text-primary">{conditions.length ? <ul className="m-0 list-disc pl-5">{conditions.map((phrase, index) => <li key={index}>{capital(phrase)}</li>)}</ul> : <span className="text-text-muted">Always</span>}</dd>
      <dt className="type-canopy-label pt-0.5 text-xs">Then</dt>
      <dd className="m-0 text-text-primary"><ol className="m-0 list-decimal pl-5">{rule.actions.map((action, index) => <li key={index}>{capital(actionPhrase(action, names))}{"message" in action ? <span className="text-text-secondary">: &ldquo;{action.message}&rdquo;</span> : "body" in action ? <span className="text-text-secondary">: &ldquo;{action.body}&rdquo;</span> : null}</li>)}</ol></dd>
    </dl> : <RuleLog workspaceId={workspaceId} automationId={rule.id} ruleName={rule.name} />}
  </section>;
}

export function AutomationsPage({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const utils = trpc.useUtils();
  const rules = trpc.automation.list.useQuery({ workspaceId });
  const workspace = trpc.workspace.getById.useQuery({ workspaceId }, { staleTime: 60_000 });
  const reorder = trpc.automation.reorder.useMutation({ onSettled: () => void utils.automation.list.invalidate({ workspaceId }) });
  const [editing, setEditing] = useState<Editing>(null);
  const [gallery, setGallery] = useState(false);
  const [deleting, setDeleting] = useState<AutomationView | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const list = rules.data ?? [];
  const role = (workspace.data as { viewerRole?: string } | undefined)?.viewerRole;
  const canManage = list[0]?.viewer.canManage ?? (role ? MANAGER_ROLES.has(role) : false);
  const requested = params.get("rule");
  const selected = list.find((rule) => rule.id === requested) ?? null;
  const on = list.filter((rule) => rule.enabled).length;

  const select = (automationId: string | null) => {
    router.replace(`/workspace/${workspaceId}/automations${automationId ? `?rule=${automationId}` : ""}`, { scroll: false });
  };

  // A rule deleted elsewhere leaves the detail.
  useEffect(() => {
    if (requested && rules.data && !selected) select(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, rules.data, selected]);

  const move = (index: number, delta: -1 | 1) => {
    const rule = list[index];
    const target = index + delta;
    if (!rule || target < 0 || target >= list.length) return;
    // beforeId is the rule that ends up just above, afterId the one just below.
    const others = list.filter((item) => item.id !== rule.id);
    const above = others[target - 1] ?? null;
    const below = others[target] ?? null;
    reorder.mutate({ workspaceId, automationId: rule.id, beforeId: above?.id ?? null, afterId: below?.id ?? null });
    setAnnouncement(`${rule.name} moved to position ${target + 1} of ${list.length}.`);
  };

  const pickTemplate = (template: AutomationTemplate) => {
    setGallery(false);
    setEditing({ mode: "new", template: template.rule });
  };

  const actions = canManage ? <>
    <Button variant="secondary" icon={<LayoutTemplate size={15} aria-hidden="true" />} onClick={() => setGallery(true)}>From a template</Button>
    <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setEditing({ mode: "new" })}>New rule</Button>
  </> : null;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow={workspace.data?.name ?? "Work"}
      title="Automations"
      meta={rules.data ? <>
        <span>{list.length} {list.length === 1 ? "rule" : "rules"}</span>
        <span aria-hidden="true">·</span>
        <span>{on} on</span>
        {!canManage ? <><span aria-hidden="true">·</span><span>Owners and admins change rules</span></> : null}
      </> : null}
      actions={actions}
    />
    <p aria-live="polite" className="sr-only">{announcement}</p>

    <div className="mt-6 min-w-0" aria-busy={rules.isFetching || undefined}>
      {rules.isLoading ? <LoadingState label="Loading rules…" /> : null}
      {rules.error ? <ErrorState title="Rules didn't load" description={rules.error.message} onRetry={() => void rules.refetch()} retrying={rules.isFetching} /> : null}
      {rules.data && !list.length ? <div className="canopy-rise flex flex-col items-center gap-3 rounded-[14px] border border-dashed border-border px-6 py-14 text-center">
        <span aria-hidden="true" className="grid size-12 place-items-center rounded-2xl bg-surface-subtle text-text-muted"><Bot size={22} /></span>
        <h2 className="m-0 text-base font-semibold text-text-primary">No rules yet</h2>
        <p className="m-0 max-w-md text-sm leading-6 text-text-secondary">{EMPTY_COPY.automations}{canManage ? "" : " Owners and admins create rules."}</p>
        {canManage ? <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" icon={<LayoutTemplate size={15} aria-hidden="true" />} onClick={() => setGallery(true)}>Browse templates</Button>
          <Button variant="ghost" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setEditing({ mode: "new" })}>New rule</Button>
        </div> : null}
      </div> : null}

      {list.length ? <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
        <section aria-labelledby="rules-heading" className="flex min-w-0 flex-col gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="rules-heading" className="type-canopy-label m-0 text-xs">Rules, in run order</h2>
            <span className="text-xs text-text-muted">{list.length} of 25</span>
          </div>
          <ul aria-label="Rules" className="canopy-stagger m-0 flex list-none flex-col gap-2 p-0">
            {list.map((rule, index) => <li key={rule.id} className="min-w-0">
              <RuleCard
                rule={rule}
                index={index}
                count={list.length}
                selected={rule.id === selected?.id}
                workspaceId={workspaceId}
                canManage={canManage}
                onSelect={() => select(rule.id)}
                onMove={(delta) => move(index, delta)}
              />
            </li>)}
          </ul>
        </section>
        <div className="min-w-0">
          {selected ? <RuleDetail
            key={selected.id}
            rule={selected}
            workspaceId={workspaceId}
            canManage={canManage}
            onEdit={() => setEditing({ mode: "edit", rule: selected })}
            onDelete={() => setDeleting(selected)}
          /> : <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-border px-6 py-10 text-center">
            <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-surface-subtle text-text-muted"><ListChecks size={18} /></span>
            <p className="m-0 max-w-sm text-sm leading-6 text-text-secondary">Choose a rule to see what it does and its log.</p>
          </div>}
        </div>
      </div> : null}
    </div>

    {gallery ? <TemplateGallery workspaceId={workspaceId} onPick={pickTemplate} onClose={() => setGallery(false)} /> : null}
    {editing ? <RuleBuilder
      workspaceId={workspaceId}
      rule={editing.mode === "edit" ? editing.rule : undefined}
      template={editing.mode === "new" ? editing.template : undefined}
      onClose={() => setEditing(null)}
      onSaved={(automationId) => select(automationId)}
    /> : null}
    {deleting ? <DeleteRuleDialog rule={deleting} workspaceId={workspaceId} onClose={() => setDeleting(null)} onDeleted={() => select(null)} /> : null}
  </div>;
}
