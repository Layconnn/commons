"use client";

import { DECISION_TYPE_LABELS, DECISION_TYPES, type DecisionType } from "@/lib/decision-templates";

// One line per type, so the choice is clear without opening anything.
export const DECISION_TYPE_HINTS: Record<DecisionType, string> = {
  GENERAL: "Why, alternatives and follow-up",
  ADR: "Architecture: context and consequences",
  RFC: "A proposal open for comment",
  PRODUCT: "A bet and how you'll know it worked",
  POLICY: "A rule and who it covers",
  INCIDENT: "Impact, cause, fix and prevention",
};

// A browser may end a line at a hyphen; "follow-up" stays one word.
const wholeWords = (text: string) => text.split(/(\S+-\S+)/).map((part, index) => index % 2 ? <span key={index} className="whitespace-nowrap">{part}</span> : part);

// The type step of the decision form (signature depth FRD, F5, FR-13): six
// native radios in a labelled group, General first. Arrow keys move between
// them as with any radio group.
export function DecisionTypePicker({ prefix, value, onChange, disabled = false }: {
  prefix: string;
  value: DecisionType;
  onChange: (type: DecisionType) => void;
  disabled?: boolean;
}) {
  return <fieldset disabled={disabled} className="@container min-w-0">
    <legend className="text-sm font-medium text-text-primary">Decision type</legend>
    <p id={`${prefix}-type-help`} className="mt-1 text-xs leading-5 text-text-muted">The type chooses the fields below. You can change it while the decision is a proposal.</p>
    {/* As many columns as the form has room for, not the window, so a card never splits a word. */}
    <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 wrap-break-word @min-[17rem]:grid-cols-2 @min-[32rem]:grid-cols-3 @min-[64rem]:grid-cols-6">
      {DECISION_TYPES.map((type) => {
        const checked = type === value;
        return <label key={type} className={`relative flex min-h-16 min-w-0 cursor-pointer flex-col justify-center rounded-sm border px-3 py-2 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus-ring ${checked ? "border-brand-action bg-surface-active shadow-[inset_0_0_0_1px_var(--color-brand-action)]" : "border-control-border bg-surface hover:bg-surface-hover"} ${disabled ? "cursor-not-allowed opacity-60" : ""}`}>
          <input type="radio" name={`${prefix}-type`} value={type} checked={checked} onChange={() => onChange(type)} aria-describedby={`${prefix}-type-${type}-hint`} className="sr-only" />
          <span className="text-sm font-medium text-text-primary">{DECISION_TYPE_LABELS[type]}</span>
          <span id={`${prefix}-type-${type}-hint`} className="mt-0.5 text-xs leading-4 text-text-muted">{wholeWords(DECISION_TYPE_HINTS[type])}</span>
        </label>;
      })}
    </div>
  </fieldset>;
}
