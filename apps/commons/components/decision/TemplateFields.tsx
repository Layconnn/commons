import type { FieldErrors, UseFormRegister } from "react-hook-form";

import { Markdown } from "@/components/common/Markdown";
import { MarkdownField } from "@/components/common/MarkdownField";
import { FieldNotices } from "@/components/premises/writing/FieldNotices";
import type { PremiseNotices } from "@/components/premises/writing/usePremiseNotices";
import { SectionLabel } from "@/components/ui/Canopy";
import { DECISION_TYPE_LABELS, fieldsForType, requiredFieldLabel, requiredTemplateKey, templateValues, type DecisionType } from "@/lib/decision-templates";
import type { DecisionDraft } from "./decisionFields";

// A type's template fields (signature depth FRD, F5, FR-13, FR-14): the
// editor for the form and the read-only sections for the record.

// One hint per key, for the form. Keys without one show only their label.
const HINTS: Record<string, string> = {
  rationale: "Why is this the right choice? Required before finalization.",
  alternatives: "What else was considered, and why not?",
  followUp: "Informational next steps; this is not a task assignment.",
  context: "The forces at play and what prompted the decision.",
  consequences: "What becomes easier or harder because of it.",
  summary: "The proposal in a few sentences.",
  motivation: "Why this is worth doing now.",
  proposal: "The detailed design or plan.",
  drawbacks: "Costs, risks and reasons not to.",
  openQuestions: "What still needs an answer.",
  problem: "The user or business problem being solved.",
  bet: "What you will build or change, and why you expect it to work.",
  successMetric: "The signal that tells you it worked.",
  scope: "The people, teams or systems the policy applies to.",
  rule: "What must or must not happen.",
  exceptions: "When the rule does not apply, and who can grant one.",
  impact: "Who and what was affected, and for how long.",
  cause: "What caused it, as far as you know.",
  fix: "What was done to restore service.",
  prevention: "What will stop it happening again.",
};

const control = "mt-2 w-full rounded-[10px] border border-control-border bg-surface px-3.5 py-2.5 text-sm leading-6 text-text-primary placeholder:text-text-muted disabled:opacity-60";

export function TemplateFieldsEditor({ prefix, type, register, errors, disabled = false, premises }: {
  prefix: string;
  type: DecisionType;
  register: UseFormRegister<DecisionDraft>;
  errors: FieldErrors<DecisionDraft>;
  disabled?: boolean;
  premises: PremiseNotices;
}) {
  const items = fieldsForType(type);
  return <div className="grid min-w-0 gap-4 md:grid-cols-2">
    {items.map((item, index) => {
      const id = `${prefix}-field-${item.key}`;
      const error = errors.fields?.[item.key]?.message;
      // The first field (and a lone last one) spans both columns.
      const wide = index === 0 || (index === items.length - 1 && items.length % 2 === 0);
      return <div key={`${type}-${item.key}`} className={wide ? "min-w-0 md:col-span-2" : "min-w-0"}>
        <label htmlFor={id} className="block text-sm font-medium text-text-primary">
          {item.label}{item.required ? <span className="ml-1.5 text-xs font-normal text-text-muted">(required)</span> : null}
        </label>
        {HINTS[item.key] ? <p id={`${id}-help`} className="mt-1 text-xs leading-5 text-text-muted">{HINTS[item.key]}</p> : null}
        <div className="mt-2"><MarkdownField><textarea
          id={id}
          {...register(`fields.${item.key}`)}
          maxLength={item.max}
          rows={wide ? 3 : 2}
          disabled={disabled}
          aria-required={item.required || undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : HINTS[item.key] ? `${id}-help` : undefined}
          className={`${control} min-h-20 resize-y`}
        /></MarkdownField></div>
        {error ? <p id={`${id}-error`} role="alert" className="mt-1 text-sm text-danger">{error}</p> : null}
        <FieldNotices premises={premises} fieldId={id} />
      </div>;
    })}
  </div>;
}

type TemplateRecord = Parameters<typeof templateValues>[0];

// The record's template sections in the type's order. Empty fields are left
// out, except the field the type needs before finalization.
export function TemplateFieldsView({ record }: { record: TemplateRecord }) {
  const values = templateValues(record);
  const required = record.type === "GENERAL" ? "rationale" : requiredTemplateKey(record.type);
  const items = fieldsForType(record.type).filter((item) => values[item.key] || item.key === required);
  if (!items.length) return null;
  return <div className="mt-7 grid min-w-0 gap-7 md:grid-cols-2">
    {items.map((item, index) => {
      const id = `template-${item.key}-heading`;
      const wide = items.length === 1 || (index === items.length - 1 && items.length % 2 === 1 && index > 0);
      return <section key={item.key} aria-labelledby={id} className={`min-w-0 ${wide ? "md:col-span-2" : ""}`}>
        <SectionLabel as="h2" id={id}>{item.label}</SectionLabel>
        <div className="mt-2.5 wrap-anywhere leading-relaxed text-text-secondary">{values[item.key] ? <Markdown text={values[item.key]!} /> : <span className="text-text-muted">Not recorded yet.</span>}</div>
      </section>;
    })}
  </div>;
}

// What a proposal still needs before a manager can finalize it, or null. The
// server checks the same: an outcome, and the rationale for General or the
// type's required field otherwise.
export function finalizeBlocker(record: TemplateRecord & { outcome?: string | null }): string | null {
  const values = templateValues(record);
  if (record.type === "GENERAL") {
    return record.outcome?.trim() && values.rationale ? null : "Add an outcome and rationale before finalizing";
  }
  const label = requiredFieldLabel(record.type);
  const key = requiredTemplateKey(record.type);
  if (!record.outcome?.trim()) return "Add an outcome before finalizing";
  return key && !values[key] ? `Add ${label ?? "the required field"} before finalizing this ${DECISION_TYPE_LABELS[record.type]}` : null;
}
