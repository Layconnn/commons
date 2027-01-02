"use client";

import { AlertTriangle, ArrowUpDown, LayoutTemplate, Link2, PanelRightOpen, Pencil, Plus, Power, ScrollText, Trash2, X, Zap, ZapOff } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useId, useState } from "react";

import type { AutomationTemplate, AutomationView, RuleDefinition } from "@repo/validators/automation";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ActionModal } from "@/components/common/ActionModal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import type { RowAction } from "@/components/ui/RowMenu";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { StatusPill } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { SelectField } from "@/components/work/RowFields";
import { useCopyLink } from "@/components/work/useCopyLink";
import { EMPTY_COPY, ERROR_COPY } from "@/lib/work/labels";
import { FAILURE_STREAK_OFF } from "@/lib/work/limits";
import { actionPhrase, conditionPhrase, summarizeRule } from "@/lib/work/rule-summary";
import { trpc } from "@/lib/trpc/api-client";

import { RuleBuilder } from "./RuleBuilder";
import { RuleLog } from "./RuleLog";
import { TemplateGallery } from "./TemplateGallery";
import { useRuleOptions } from "./useRuleOptions";

// The Automations page (work FRD, F15, FR-61 to FR-69): the workspace's
// rules in run order as a table, each with its plain-language summary, on or
// off, last run and menu of actions; the chosen rule (?rule=<id>, which the
// activity feed and managers' notices link to) beside the list with its
// sentence and its log. Managers create (New rule, From a template), edit,
// reorder, turn on and off and delete; everyone else reads. Full width: list
// and detail side by side on wide screens once a rule is chosen, stacked on phones.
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

// On or off from the list, with what it means, in its own dialog.
function ToggleRuleDialog({ rule, workspaceId, onClose }: { rule: AutomationView; workspaceId: string; onClose: () => void }) {
  const utils = trpc.useUtils();
  const setEnabled = trpc.automation.setEnabled.useMutation({
    onSuccess: () => {
      void utils.automation.list.invalidate({ workspaceId });
      void utils.automation.get.invalidate({ workspaceId, automationId: rule.id });
    },
  });
  const verb = rule.enabled ? "Turn off" : "Turn on";
  return <ActionModal title={`${verb} this rule?`} description={<>&ldquo;{rule.name}&rdquo; {rule.enabled ? "stops running. Its log stays, and you can turn it on again." : "runs from now on. Nothing that already happened is changed."}</>}
    confirmLabel={verb} busy={setEnabled.isPending} error={setEnabled.error?.message} onClose={onClose}
    onConfirm={() => setEnabled.mutate({ workspaceId, automationId: rule.id, enabled: !rule.enabled }, { onSuccess: onClose })} />;
}

function OrderDialog({ rule, rules, onMove, onClose }: { rule: AutomationView; rules: AutomationView[]; onMove: (rule: AutomationView, target: number) => void; onClose: () => void }) {
  const index = rules.findIndex((item) => item.id === rule.id);
  const [target, setTarget] = useState(String(index));
  const place = (position: number) => {
    const before = rules.filter((item) => item.id !== rule.id)[position - 1];
    return position === 0 ? "First" : before ? `${position + 1}, after ${before.name}` : String(position + 1);
  };
  return <ActionModal title="Change run order" description={<>Rules run from first to last. &ldquo;{rule.name}&rdquo; is number {index + 1} of {rules.length}.</>} confirmLabel="Save order" disabled={Number(target) === index} onClose={onClose}
    onConfirm={() => { onMove(rule, Number(target)); onClose(); }}>
    <SelectField label="Runs" value={target} onChange={setTarget} options={rules.map((_, position) => ({ value: String(position), label: place(position) }))} />
  </ActionModal>;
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
  return <ActionModal title="Delete this rule?" description={<>&ldquo;{rule.name}&rdquo; stops running and its log is deleted. Changes it already made stay.</>} confirmLabel="Delete rule" busyLabel="Deleting…" danger
    busy={remove.isPending} error={remove.error?.message} onClose={onClose} onConfirm={() => remove.mutate({ workspaceId, automationId: rule.id })} />;
}

type DetailTab = "rule" | "log";

function RuleDetail({ rule, workspaceId, canManage, initialTab, onEdit, onDelete, onClose }: { rule: AutomationView; workspaceId: string; canManage: boolean; initialTab: DetailTab; onEdit: () => void; onDelete: () => void; onClose: () => void }) {
  const id = useId();
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const { names } = useRuleOptions(workspaceId);
  const conditions = rule.conditions.map((condition) => conditionPhrase(condition, names)).filter((phrase): phrase is string => Boolean(phrase));
  // "A task's status changes from Todo to In review": the trigger with its from and to.
  const when = summarizeRule({ trigger: rule.trigger, conditions: rule.conditions.filter((condition) => condition.type === "statusChange"), actions: [] }).replace(/^When /, "").replace(/\.$/, "");
  return <section aria-labelledby={`${id}-title`} className="canopy-rise flex min-w-0 flex-col gap-6 max-lg:border-t max-lg:border-border max-lg:pt-8 lg:border-l lg:border-border lg:pl-8">
    <header className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-[1_1_16rem]">
        <h2 id={`${id}-title`} className="type-section-title m-0 wrap-anywhere">{rule.name}</h2>
        <p className="m-0 mt-2 text-sm text-text-muted">Created by {rule.createdBy} · {lastRunLabel(rule)} · {rule.runs30d} {rule.runs30d === 1 ? "run" : "runs"} in 30 days</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? <>
          <RuleSwitch rule={rule} workspaceId={workspaceId} />
          <Button size="sm" variant="secondary" icon={<Pencil size={14} aria-hidden="true" />} onClick={onEdit}>Edit</Button>
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} aria-hidden="true" />} onClick={onDelete} aria-label={`Delete ${rule.name}`}>Delete</Button>
        </> : <StatusPill tone={rule.enabled ? "decided" : "neutral"}>{rule.enabled ? "On" : "Off"}</StatusPill>}
        <Button size="sm" variant="ghost" icon={<X size={15} aria-hidden="true" />} onClick={onClose}>Close</Button>
      </div>
    </header>

    {isTurnedOff(rule) ? <p className="m-0 flex items-start gap-2 rounded-sm bg-attention-soft px-3 py-2.5 text-sm leading-6 text-attention-text">
      <AlertTriangle size={16} aria-hidden="true" className="mt-1 shrink-0" />
      <span>{ERROR_COPY.ruleOff((rule.lastError ?? "").replace(/\.$/, ""))}</span>
    </p> : null}
    {rule.problems.length ? <div className="rounded-sm bg-attention-soft px-3 py-2.5 text-sm leading-6 text-attention-text">
      <p className="m-0 flex items-center gap-2 font-medium"><AlertTriangle size={16} aria-hidden="true" />This rule needs a fix{canManage ? "" : " from an owner or admin"}</p>
      <ul className="m-0 mt-1 list-disc pl-8">{rule.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
    </div> : null}

    <p className="m-0 max-w-[72ch] text-text-primary">{rule.summary}</p>

    <div className="self-start"><SegmentedControl<DetailTab> label="Rule view" value={tab} onChange={setTab} options={[{ value: "rule", label: "Rule" }, { value: "log", label: "Log" }]} /></div>
    {tab === "rule" ? <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-[5rem_minmax(0,1fr)]">
      <dt className="type-canopy-label pt-0.5">When</dt>
      <dd className="m-0 text-text-primary">{capital(when)}</dd>
      <dt className="type-canopy-label pt-0.5">If</dt>
      <dd className="m-0 text-text-primary">{conditions.length ? <ul className="m-0 list-disc pl-5">{conditions.map((phrase, index) => <li key={index}>{capital(phrase)}</li>)}</ul> : <span className="text-text-muted">Always</span>}</dd>
      <dt className="type-canopy-label pt-0.5">Then</dt>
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
  const [dialog, setDialog] = useState<{ kind: "toggle" | "order" | "delete"; rule: AutomationView } | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("rule");
  const { copyLink, notice } = useCopyLink();
  const [announcement, setAnnouncement] = useState("");

  const list = rules.data ?? [];
  const role = (workspace.data as { viewerRole?: string } | undefined)?.viewerRole;
  const canManage = list[0]?.viewer.canManage ?? (role ? MANAGER_ROLES.has(role) : false);
  const requested = params.get("rule");
  const selected = list.find((rule) => rule.id === requested) ?? null;
  const on = list.filter((rule) => rule.enabled).length;

  const select = (automationId: string | null, tab: DetailTab = "rule") => {
    setDetailTab(tab);
    router.replace(`/workspace/${workspaceId}/automations${automationId ? `?rule=${automationId}` : ""}`, { scroll: false });
  };

  // A rule deleted elsewhere leaves the detail. A rule just saved may not be
  // in the list yet, so only one that was here counts.
  const shownId = useRef<string | null>(null);
  useEffect(() => {
    if (selected) shownId.current = selected.id;
    else if (requested && rules.data && shownId.current === requested) router.replace(`/workspace/${workspaceId}/automations`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, rules.data, selected]);

  const move = (rule: AutomationView, target: number) => {
    // beforeId is the rule that ends up just above, afterId the one just below.
    const others = list.filter((item) => item.id !== rule.id);
    reorder.mutate({ workspaceId, automationId: rule.id, beforeId: others[target - 1]?.id ?? null, afterId: others[target]?.id ?? null });
    setAnnouncement(`${rule.name} moved to position ${target + 1} of ${list.length}.`);
  };

  const actionsOf = (rule: AutomationView): RowAction[] => [
    { key: "log", label: "View log", icon: ScrollText, onSelect: () => select(rule.id, "log") },
    ...(canManage ? [
      { key: "edit", label: "Edit", icon: Pencil, onSelect: () => setEditing({ mode: "edit" as const, rule }) },
      { key: "toggle", label: rule.enabled ? "Turn off" : "Turn on", icon: Power, onSelect: () => setDialog({ kind: "toggle" as const, rule }) },
      ...(list.length > 1 ? [{ key: "order", label: "Change run order", icon: ArrowUpDown, onSelect: () => setDialog({ kind: "order" as const, rule }) }] : []),
    ] : []),
    { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(`/workspace/${workspaceId}/automations?rule=${rule.id}`) },
    ...(canManage ? [{ key: "delete", label: "Delete", icon: Trash2, danger: true, onSelect: () => setDialog({ kind: "delete" as const, rule }) }] : []),
  ];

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
      meta={rules.data ? <div className={metaLine}>
        <span>{list.length} {list.length === 1 ? "rule" : "rules"}</span>
        <span className={metaDot}>{on} on</span>
        {!canManage ? <span className={metaDot}>Owners and admins change rules</span> : null}
      </div> : null}
      actions={actions}
    />
    <p aria-live="polite" className="sr-only">{announcement}</p>

    <div className="mt-8 min-w-0" aria-busy={rules.isFetching || undefined}>
      {rules.isLoading ? <LoadingState label="Loading rules…" /> : null}
      {rules.error ? <ErrorState title="Rules didn't load" description={rules.error.message} onRetry={() => void rules.refetch()} retrying={rules.isFetching} /> : null}
      {rules.data && !list.length ? <div className="canopy-rise flex flex-col items-start gap-3 border-y border-border py-10">
        <h2 className="type-section-title m-0">No rules yet</h2>
        <p className="m-0 max-w-[60ch] text-text-secondary">{EMPTY_COPY.automations}{canManage ? "" : " Owners and admins create rules."}</p>
        {canManage ? <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<LayoutTemplate size={15} aria-hidden="true" />} onClick={() => setGallery(true)}>Browse templates</Button>
          <Button variant="ghost" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setEditing({ mode: "new" })}>New rule</Button>
        </div> : null}
      </div> : null}

      {list.length ? <div className={`grid min-w-0 grid-cols-1 gap-8 ${selected ? "lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" : ""}`}>
        <section aria-labelledby="rules-heading" className="flex min-w-0 flex-col gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="rules-heading" className="type-card-title m-0">Rules, in run order</h2>
            <span className="text-sm text-text-muted">{list.length} of 25</span>
          </div>
          <DataTable
            label="Rules"
            rows={list}
            rowKey={(rule) => rule.id}
            rowName={(rule) => rule.name}
            button={(rule) => ({ key: "view", label: "View rule", icon: PanelRightOpen, onSelect: () => select(rule.id) })}
            details={false}
            actions={actionsOf}
            rowProps={(rule) => ({ className: rule.id === selected?.id ? "bg-surface-hover shadow-[inset_3px_0_0_var(--color-brand-action)]" : "", "aria-current": rule.id === selected?.id ? "true" : undefined })}
            columns={[
              { key: "rule", header: "Rule", cell: (rule) => <RowTitle icon={<span className={rule.id === selected?.id ? "pl-3" : ""}>{rule.problems.length || isTurnedOff(rule)
                ? <><AlertTriangle size={15} aria-hidden="true" className="text-attention-text" /><span className="sr-only">{isTurnedOff(rule) ? "Turned off after failures" : "Needs a fix"}: </span></>
                : rule.enabled ? <Zap size={15} aria-hidden="true" /> : <ZapOff size={15} aria-hidden="true" />}</span>}>
                <button type="button" onClick={() => select(rule.id)} className="max-w-full truncate align-bottom underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{rule.name}</button>
              </RowTitle> },
              { key: "state", header: "State", width: "w-16", from: "sm", cell: (rule) => rule.enabled ? "On" : "Off" },
              { key: "does", header: "What it does", width: "w-80", from: "lg", cell: (rule) => rule.summary },
              { key: "last", header: "Last run", width: "w-36", from: "xl", cell: (rule) => lastRunLabel(rule) },
            ]}
          />
        </section>
        {selected ? <div className="min-w-0"><RuleDetail
            key={`${selected.id}-${detailTab}`}
            initialTab={detailTab}
            onClose={() => select(null)}
            rule={selected}
            workspaceId={workspaceId}
            canManage={canManage}
            onEdit={() => setEditing({ mode: "edit", rule: selected })}
            onDelete={() => setDialog({ kind: "delete", rule: selected })}
          /></div> : null}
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
    {notice}
    {dialog?.kind === "toggle" ? <ToggleRuleDialog rule={dialog.rule} workspaceId={workspaceId} onClose={() => setDialog(null)} /> : null}
    {dialog?.kind === "order" ? <OrderDialog rule={dialog.rule} rules={list} onMove={move} onClose={() => setDialog(null)} /> : null}
    {dialog?.kind === "delete" ? <DeleteRuleDialog rule={dialog.rule} workspaceId={workspaceId} onClose={() => setDialog(null)} onDeleted={() => { if (dialog.rule.id === selected?.id) select(null); }} /> : null}
  </div>;
}
