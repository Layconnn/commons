"use client";

import { Grid3x3 } from "lucide-react";
import { useEffect, type RefObject } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { z } from "zod";

import { createDecisionFieldsSchema, decisionTypeSchema, optionsMatrixSchema, type OptionsMatrix } from "@repo/validators/decision";
import { MarkdownField } from "@/components/common/MarkdownField";
import { FieldNotices, PremiseAnnouncer } from "@/components/premises/writing/FieldNotices";
import { ReasonsField } from "@/components/premises/writing/ReasonsField";
import type { NoticeAnswer, Reason } from "@/components/premises/writing/types";
import { premisePayload, reasonFields, usePremiseNotices } from "@/components/premises/writing/usePremiseNotices";
import { usePremiseList } from "@/hooks/usePremiseList";
import { DECISION_TYPE_LABELS, DECISION_TEMPLATES, draftPayload, fieldsForType, templateValues, typeChangeNotice, type DecisionType } from "@/lib/decision-templates";
import { readMatrix } from "@/lib/options-matrix";
import { DecisionTypePicker } from "./DecisionTypePicker";
import { blankMatrix, matrixForSave, OptionsMatrixEditor } from "./OptionsMatrix";
import { TemplateFieldsEditor } from "./TemplateFields";

// The decision draft shared by the new-decision form and the record's editor
// (signature depth FRD, F5, F6). Template text lives in `fields` by key for
// every type the member has tried, so changing type keeps it (FR-15); only
// the chosen type's keys are validated and sent. Empty optional text stays in
// the form and becomes absent or null at the API boundary.

function matrixProblem(matrix: OptionsMatrix): string | null {
  if ([...matrix.criteria, ...matrix.options].some((item) => !item.label.trim())) return "Give every criterion and option a name.";
  const parsed = optionsMatrixSchema.safeParse(matrixForSave(matrix));
  return parsed.success ? null : parsed.error.issues[0]?.message ?? "Check the options matrix.";
}

export const decisionDraftSchema = z.object({
  question: createDecisionFieldsSchema.shape.question,
  outcome: z.string().max(5000),
  type: decisionTypeSchema,
  fields: z.record(z.string(), z.string()),
  matrix: z.custom<OptionsMatrix>((value) => typeof value === "object" && value !== null).nullable(),
  // What it rests on (Public Premises FR-57).
  reasons: z.array(z.custom<Reason>((value) => typeof value === "object" && value !== null)),
}).superRefine((draft, ctx) => {
  for (const item of fieldsForType(draft.type)) {
    const value = draft.fields[item.key] ?? "";
    if (value.length > item.max) ctx.addIssue({ code: "custom", path: ["fields", item.key], message: `Keep this field within ${item.max.toLocaleString("en")} characters.` });
    else if (item.required && !value.trim()) ctx.addIssue({ code: "custom", path: ["fields", item.key], message: `${DECISION_TYPE_LABELS[draft.type]} decisions need ${item.label.toLowerCase()}.` });
  }
  const problem = draft.matrix ? matrixProblem(draft.matrix) : null;
  if (problem) ctx.addIssue({ code: "custom", path: ["matrix"], message: problem });
});
export type DecisionDraft = z.infer<typeof decisionDraftSchema>;

export const blankDecisionDraft: DecisionDraft = { question: "", outcome: "", type: "GENERAL", fields: {}, matrix: null, reasons: [] };

// A record's content as a draft for the editor.
export function draftFromRecord(record: Parameters<typeof templateValues>[0] & { question: string; outcome: string | null; optionsMatrix?: unknown; assumptions?: readonly { id: string; text: string; premise?: { number: number } | null }[] }): DecisionDraft {
  return { question: record.question, outcome: record.outcome ?? "", type: record.type, fields: templateValues(record), matrix: readMatrix(record.optionsMatrix), reasons: (record.assumptions ?? []).map(({ id, text, premise }) => ({ key: id, id, text, premise: premise?.number ?? null })) };
}

// Only the chosen type's text, for when the form closes (FR-15).
export function withoutHiddenFields(draft: DecisionDraft): DecisionDraft {
  const keys = new Set(DECISION_TEMPLATES[draft.type].map((item) => item.key));
  return { ...draft, fields: Object.fromEntries(Object.entries(draft.fields).filter(([key]) => keys.has(key))) };
}

// The type, template fields and matrix for decision.create.
export function createContent(draft: DecisionDraft) {
  const { templateFields, ...columns } = draftPayload(draft.type, draft.fields);
  return {
    question: draft.question.trim(),
    outcome: optionalCreate(draft.outcome),
    type: draft.type,
    ...columns,
    ...(Object.keys(templateFields).length ? { templateFields } : {}),
    ...(draft.matrix ? { optionsMatrix: matrixForSave(draft.matrix) } : {}),
  };
}

// The same for decision.edit: the type's full set, with cleared text as null.
// Columns the type has no place for are left out; the server clears them.
export function editContent(draft: DecisionDraft) {
  const { templateFields, ...columns } = draftPayload(draft.type, draft.fields);
  const column = (key: "rationale" | "alternatives" | "followUp") => (fieldsForType(draft.type).some((item) => item.key === key) ? { [key]: columns[key] ?? null } : {});
  return {
    question: draft.question.trim(),
    outcome: optionalEdit(draft.outcome),
    type: draft.type,
    ...column("rationale"),
    ...column("alternatives"),
    ...column("followUp"),
    templateFields: Object.keys(templateFields).length ? templateFields : null,
    optionsMatrix: draft.matrix ? matrixForSave(draft.matrix) : null,
  };
}

const control = "mt-2 w-full rounded-[10px] border border-control-border bg-surface px-3.5 py-2.5 text-sm leading-6 text-text-primary placeholder:text-text-muted disabled:opacity-60";

// What the form sends about its reasons and notices, read when it is sent.
export type PremisesHandle = RefObject<(() => ReturnType<typeof premisePayload>) | null>;

export function DecisionFields({ prefix, form, disabled = false, premisesRef, answers }: {
  prefix: string;
  form: UseFormReturn<DecisionDraft>;
  disabled?: boolean;
  premisesRef: PremisesHandle;
  // The answers a saved decision already has, when it is edited.
  answers?: Record<number, NoticeAnswer>;
}) {
  const { register, formState: { errors }, setValue, control: formControl } = form;
  const type = (useWatch({ control: formControl, name: "type" }) ?? "GENERAL") as DecisionType;
  const fields = useWatch({ control: formControl, name: "fields" }) ?? {};
  const matrix = useWatch({ control: formControl, name: "matrix" }) ?? null;
  const question = useWatch({ control: formControl, name: "question" }) ?? "";
  const outcome = useWatch({ control: formControl, name: "outcome" }) ?? "";
  const reasons = useWatch({ control: formControl, name: "reasons" }) ?? [];
  // Public Premises (FR-58): matched here, in the browser, after a pause in
  // typing. The order is the form's.
  const list = usePremiseList();
  const premises = usePremiseNotices({
    fields: [
      { id: `${prefix}-question`, field: "question", text: question },
      { id: `${prefix}-outcome`, field: "outcome", text: outcome },
      ...fieldsForType(type).map((item) => ({ id: `${prefix}-field-${item.key}`, field: item.key, text: fields[item.key] ?? "" })),
      ...reasonFields(prefix, reasons),
    ],
    ...list,
    initialAnswers: answers,
  });
  useEffect(() => { premisesRef.current = () => premisePayload(reasons, prefix, premises.answers); });
  const notice = typeChangeNotice(fields, type);
  const setMatrix = (next: OptionsMatrix | null) => setValue("matrix", next, { shouldDirty: true, shouldValidate: Boolean(errors.matrix) });

  return <div className="space-y-5">
    <div>
      <label htmlFor={`${prefix}-question`} className="block text-sm font-medium text-text-primary">Decision question</label>
      <p id={`${prefix}-question-help`} className="mt-1 text-xs leading-5 text-text-muted">State the choice this record should preserve.</p>
      <input id={`${prefix}-question`} {...register("question")} maxLength={240} required disabled={disabled} aria-invalid={Boolean(errors.question)} aria-describedby={errors.question ? `${prefix}-question-error` : `${prefix}-question-help`} className={`${control} min-h-11`} placeholder="Which approach should we take?" />
      {errors.question ? <p id={`${prefix}-question-error`} role="alert" className="mt-1 text-sm text-danger">Enter a question of up to 240 characters.</p> : null}
      <FieldNotices premises={premises} fieldId={`${prefix}-question`} />
    </div>
    <DecisionTypePicker prefix={prefix} value={type} disabled={disabled} onChange={(next) => setValue("type", next, { shouldDirty: true })} />
    {notice ? <p role="status" className="rounded-[10px] border-l-2 border-info bg-surface-subtle px-3 py-2 text-sm text-text-secondary">{notice}</p> : null}
    <div>
      <label htmlFor={`${prefix}-outcome`} className="block text-sm font-medium text-text-primary">Proposed outcome</label>
      <p id={`${prefix}-outcome-help`} className="mt-1 text-xs leading-5 text-text-muted">What should the team do? Required before finalization.</p>
      <div className="mt-2"><MarkdownField><textarea id={`${prefix}-outcome`} {...register("outcome")} maxLength={5000} rows={3} disabled={disabled} aria-invalid={Boolean(errors.outcome)} aria-describedby={errors.outcome ? `${prefix}-outcome-error` : `${prefix}-outcome-help`} className={`${control} min-h-20 resize-y`} /></MarkdownField></div>
      {errors.outcome ? <p id={`${prefix}-outcome-error`} role="alert" className="mt-1 text-sm text-danger">Keep this field within 5,000 characters.</p> : null}
      <FieldNotices premises={premises} fieldId={`${prefix}-outcome`} />
    </div>
    <TemplateFieldsEditor prefix={prefix} type={type} register={register} errors={errors} disabled={disabled} premises={premises} />
    {matrix
      ? <OptionsMatrixEditor prefix={prefix} value={matrix} onChange={setMatrix} onRemove={() => setMatrix(null)} disabled={disabled} error={errors.matrix?.message} />
      : <button type="button" disabled={disabled} onClick={() => setMatrix(blankMatrix())} className="inline-flex min-h-10 items-center gap-2 rounded-[10px] border border-dashed border-control-border px-3.5 text-sm font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">
        <Grid3x3 size={15} aria-hidden="true" />Add options matrix
      </button>}
    <ReasonsField prefix={prefix} value={reasons} onChange={(next) => setValue("reasons", next, { shouldDirty: true })} premises={premises} disabled={disabled} />
    <PremiseAnnouncer premises={premises} />
  </div>;
}

export function optionalCreate(value: string) { return value.trim() || undefined; }
export function optionalEdit(value: string) { return value.trim() || null; }
