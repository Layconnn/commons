"use client";

import { Plus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { PR_TRIGGERS, RULE_ACTIONS_MAX, RULE_CONDITIONS_MAX, RULE_NAME_MAX, type AutomationView, type RuleDefinition } from "@repo/validators/automation";
import type { TaskStatusValue } from "@repo/validators/task";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { fieldClasses } from "@/components/work/projects/projectUI";
import { summarizeRule } from "@/lib/work/rule-summary";
import { trpc } from "@/lib/trpc/api-client";

import { ActionRow } from "./ActionRow";
import { ConditionRow } from "./ConditionRow";
import {
  actionTypesFor,
  conditionTypesFor,
  defaultAction,
  defaultCondition,
  draftOf,
  emptyDraft,
  moveItem,
  validateDraft,
  withTrigger,
  type DraftErrors,
  type RuleDraft,
} from "./ruleDraft";
import { TriggerPicker } from "./TriggerPicker";
import { useRuleOptions } from "./useRuleOptions";

// New rule and Edit rule (work FRD, F15.2, FR-62 to FR-65, FR-69): the rule
// reads as a sentence, When <trigger> if <conditions> then <actions>, with
// the plain-language summary kept up to date below it. Members, projects
// and public channels come from the workspace; validation shows inline
// beside the part to fix, and the server checks the same rules again. A
// rule from a template is new and off until it is saved and turned on.
export type RuleBuilderProps = {
  workspaceId: string;
  // Editing this rule; creating when absent.
  rule?: AutomationView;
  // A template's rule to start from (creating).
  template?: RuleDefinition;
  onClose: () => void;
  onSaved?: (automationId: string) => void;
};

export function RuleBuilder({ workspaceId, rule, template, onClose, onSaved }: RuleBuilderProps) {
  const id = useId();
  const utils = trpc.useUtils();
  const { options, names } = useRuleOptions(workspaceId);
  const github = trpc.github.status.useQuery({ workspaceId }, { staleTime: 60_000 });
  const create = trpc.automation.create.useMutation();
  const update = trpc.automation.update.useMutation();
  const busy = create.isPending || update.isPending;

  const [draft, setDraft] = useState<RuleDraft>(() => (rule ? draftOf(rule) : template ? draftOf(template) : emptyDraft(options)));
  const [enableAfter, setEnableAfter] = useState(false);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  const summary = summarizeRule(draft, names);
  const statusChange = draft.conditions.find((condition) => condition.type === "statusChange");
  const rows = draft.conditions.map((condition, index) => ({ condition, index })).filter(({ condition }) => condition.type !== "statusChange");
  const conditionTypes = conditionTypesFor(draft.trigger);
  const isPr = (PR_TRIGGERS as readonly string[]).includes(draft.trigger);
  const githubHint = isPr && github.data && !github.data.connections.length
    ? github.data.configured
      ? "Pull request triggers run once GitHub is connected in workspace settings."
      : "GitHub isn't set up on this server yet, so pull request triggers won't run."
    : null;

  const change = (next: RuleDraft) => {
    setDraft(next);
    if (Object.keys(errors).length) setErrors({});
  };

  const setTrigger = (trigger: RuleDraft["trigger"]) => {
    const { draft: next, dropped } = withTrigger(draft, trigger, options);
    change(next);
    setNotice(dropped ? `${dropped} ${dropped === 1 ? "part" : "parts"} that don't apply to this trigger were removed.` : "");
  };

  const setStatusChange = (from: TaskStatusValue | null, to: TaskStatusValue | null) => {
    const others = draft.conditions.filter((condition) => condition.type !== "statusChange");
    change({ ...draft, conditions: from || to ? [{ type: "statusChange", from, to }, ...others] : others });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = validateDraft(draft);
    if (!result.ok) {
      setErrors(result.errors);
      setFailure("Fix the highlighted parts of the rule.");
      return;
    }
    setFailure(null);
    try {
      const saved = rule
        ? await update.mutateAsync({ workspaceId, automationId: rule.id, rule: result.rule })
        : await create.mutateAsync({ workspaceId, rule: result.rule, enabled: enableAfter });
      void utils.automation.list.invalidate({ workspaceId });
      void utils.automation.get.invalidate({ workspaceId, automationId: saved.id });
      onSaved?.(saved.id);
      onClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "That didn't save. Try again.");
    }
  };

  const section = "grid grid-cols-1 gap-2 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-4";
  const word = "type-canopy-label m-0 pt-2 text-xs";

  return <Modal
    title={rule ? "Edit rule" : "New rule"}
    description={rule ? undefined : "A rule moves work along when something happens. It runs as Commons automation."}
    onClose={onClose}
    busy={busy}
    size="wide"
    initialFocus={`[id="${id}-name"]`}
  >
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-name`} className="text-xs font-medium text-text-secondary">Name</label>
        <input
          id={`${id}-name`}
          value={draft.name}
          onChange={(event) => change({ ...draft, name: event.target.value })}
          maxLength={RULE_NAME_MAX}
          placeholder="Done on merge"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${id}-name-error` : undefined}
          className={fieldClasses}
        />
        {errors.name ? <p id={`${id}-name-error`} className="m-0 text-xs text-danger">{errors.name}</p> : null}
      </div>

      <fieldset className={`${section} m-0 min-w-0 border-0 p-0`}>
        <legend className="sr-only">When</legend>
        <p aria-hidden="true" className={word}>When</p>
        <TriggerPicker
          id={id}
          trigger={draft.trigger}
          from={statusChange?.type === "statusChange" ? statusChange.from : null}
          to={statusChange?.type === "statusChange" ? statusChange.to : null}
          onTrigger={setTrigger}
          onStatusChange={setStatusChange}
          hint={githubHint}
        />
      </fieldset>

      <fieldset className={`${section} m-0 min-w-0 border-0 p-0`}>
        <legend className="sr-only">If (all must match)</legend>
        <p aria-hidden="true" className={word}>If</p>
        <div className="flex min-w-0 flex-col gap-2">
          {rows.length ? <ul aria-label="Conditions" className="m-0 flex list-none flex-col gap-2 p-0">
            {rows.map(({ condition, index }, position) => <ConditionRow
              key={`${index}-${condition.type}`}
              id={id}
              index={position}
              condition={condition}
              trigger={draft.trigger}
              options={options}
              error={errors[`conditions.${index}`]}
              onChange={(next) => change({ ...draft, conditions: draft.conditions.map((item, at) => (at === index ? next : item)) })}
              onRemove={() => change({ ...draft, conditions: draft.conditions.filter((_item, at) => at !== index) })}
            />)}
          </ul> : <p className="m-0 pt-2 text-xs text-text-muted">{conditionTypes.length ? "No conditions: it runs every time." : "This trigger has no conditions: it runs every time."}</p>}
          {conditionTypes.length ? <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden="true" />} disabled={rows.length >= RULE_CONDITIONS_MAX} onClick={() => change({ ...draft, conditions: [...draft.conditions, defaultCondition(conditionTypes[0]!, options)] })}>Add condition</Button>
            {rows.length > 1 ? <span className="text-xs text-text-muted">All conditions must match.</span> : null}
          </div> : null}
          {errors.conditions ? <p className="m-0 text-xs text-danger">{errors.conditions}</p> : null}
        </div>
      </fieldset>

      <fieldset className={`${section} m-0 min-w-0 border-0 p-0`}>
        <legend className="sr-only">Then (in order)</legend>
        <p aria-hidden="true" className={word}>Then</p>
        <div className="flex min-w-0 flex-col gap-2">
          <ol aria-label="Actions" className="m-0 flex list-none flex-col gap-2 p-0">
            {draft.actions.map((action, index) => <ActionRow
              key={`${index}-${action.type}`}
              id={id}
              index={index}
              count={draft.actions.length}
              action={action}
              trigger={draft.trigger}
              options={options}
              error={errors[`actions.${index}`]}
              onChange={(next) => change({ ...draft, actions: draft.actions.map((item, at) => (at === index ? next : item)) })}
              onRemove={() => change({ ...draft, actions: draft.actions.filter((_item, at) => at !== index) })}
              onMove={(delta) => change({ ...draft, actions: moveItem(draft.actions, index, index + delta) })}
            />)}
          </ol>
          <div>
            <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden="true" />} disabled={draft.actions.length >= RULE_ACTIONS_MAX} onClick={() => change({ ...draft, actions: [...draft.actions, defaultAction(actionTypesFor(draft.trigger)[0]!, draft.trigger, options)] })}>Add action</Button>
          </div>
          {errors.actions ? <p className="m-0 text-xs text-danger">{errors.actions}</p> : null}
        </div>
      </fieldset>

      <section aria-labelledby={`${id}-summary-label`} className="rounded-[12px] border border-callout-line bg-callout px-4 py-3">
        <h3 id={`${id}-summary-label`} className="type-canopy-label m-0 text-[0.6875rem]">In plain words</h3>
        <p aria-live="polite" className="m-0 mt-1.5 text-sm leading-6 text-text-primary">{summary}</p>
      </section>

      <p aria-live="polite" className="sr-only">{notice}</p>
      {notice ? <p aria-hidden="true" className="m-0 -mt-2 text-xs text-text-muted">{notice}</p> : null}

      {!rule ? <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[0.8125rem] text-text-primary">
        <input type="checkbox" checked={enableAfter} onChange={(event) => setEnableAfter(event.target.checked)} className="size-4 accent-[var(--brand-action)]" />
        Turn it on when saved
      </label> : null}

      {failure ? <p role="alert" className="m-0 text-sm text-danger">{failure}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : rule ? "Save changes" : "Save rule"}</Button>
      </div>
    </form>
  </Modal>;
}
