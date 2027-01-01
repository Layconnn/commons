"use client";

import { Check, Plus, Trash2 } from "lucide-react";

import { MATRIX_LIMITS, type OptionsMatrix } from "@repo/validators/decision";
import { SectionLabel, StatusPill, TableFrame, tableClasses } from "@/components/ui/Canopy";
import { readMatrix, summarizeMatrix } from "@/lib/options-matrix";

// The options matrix (signature depth FRD, F6, FR-17, FR-18): options scored
// against weighted criteria, totals as weight × score summed, highest first.
// The editor works on a draft that may still have empty names; the form
// validates it with optionsMatrixSchema before sending.

const scale = [1, 2, 3, 4, 5] as const;
const DEFAULT_WEIGHT = 3;
const DEFAULT_SCORE = 3;

const field = "min-h-10 w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted disabled:opacity-60";
const select = "min-h-10 rounded-sm border border-control-border bg-surface pl-2.5 text-sm text-text-primary disabled:opacity-60";
const quiet = "inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium text-brand-link hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50";

// The next free id with a prefix: "o1", "o2", ... Ids only need to be unique
// within the matrix, and stay stable while the draft is edited.
function nextId(prefix: string, taken: string[]): string {
  const used = taken.map((id) => (id.startsWith(prefix) ? Number(id.slice(prefix.length)) : 0)).filter(Number.isFinite);
  return `${prefix}${Math.max(0, ...used) + 1}`;
}

export function blankMatrix(): OptionsMatrix {
  return {
    criteria: [{ id: "c1", label: "", weight: DEFAULT_WEIGHT }],
    options: [{ id: "o1", label: "", scores: { c1: DEFAULT_SCORE } }, { id: "o2", label: "", scores: { c1: DEFAULT_SCORE } }],
    chosenOptionId: null,
  };
}

// What the form sends: the chosen option defaults to the highest total.
export function matrixForSave(matrix: OptionsMatrix): OptionsMatrix {
  const trimmed: OptionsMatrix = {
    ...matrix,
    criteria: matrix.criteria.map((criterion) => ({ ...criterion, label: criterion.label.trim() })),
    options: matrix.options.map((option) => ({ ...option, label: option.label.trim() })),
  };
  return { ...trimmed, chosenOptionId: trimmed.chosenOptionId ?? summarizeMatrix(trimmed).highestOptionId };
}

export function OptionsMatrixEditor({ prefix, value, onChange, onRemove, disabled = false, error }: {
  prefix: string;
  value: OptionsMatrix;
  onChange: (matrix: OptionsMatrix) => void;
  onRemove: () => void;
  disabled?: boolean;
  error?: string;
}) {
  const summary = summarizeMatrix(value);
  const totals = new Map(summary.ranked.map((option) => [option.id, option]));
  const chosen = value.chosenOptionId ?? summary.highestOptionId;

  const addCriterion = () => {
    const id = nextId("c", value.criteria.map((criterion) => criterion.id));
    onChange({
      ...value,
      criteria: [...value.criteria, { id, label: "", weight: DEFAULT_WEIGHT }],
      options: value.options.map((option) => ({ ...option, scores: { ...option.scores, [id]: DEFAULT_SCORE } })),
    });
  };
  const removeCriterion = (id: string) => onChange({
    ...value,
    criteria: value.criteria.filter((criterion) => criterion.id !== id),
    options: value.options.map((option) => ({ ...option, scores: Object.fromEntries(Object.entries(option.scores).filter(([key]) => key !== id)) })),
  });
  const addOption = () => {
    const id = nextId("o", value.options.map((option) => option.id));
    onChange({ ...value, options: [...value.options, { id, label: "", scores: Object.fromEntries(value.criteria.map((criterion) => [criterion.id, DEFAULT_SCORE])) }] });
  };
  const removeOption = (id: string) => onChange({
    ...value,
    options: value.options.filter((option) => option.id !== id),
    chosenOptionId: value.chosenOptionId === id ? null : value.chosenOptionId,
  });
  const setCriterion = (id: string, change: Partial<{ label: string; weight: number }>) => onChange({
    ...value, criteria: value.criteria.map((criterion) => (criterion.id === id ? { ...criterion, ...change } : criterion)),
  });
  const setOption = (id: string, change: Partial<{ label: string; scores: Record<string, number> }>) => onChange({
    ...value, options: value.options.map((option) => (option.id === id ? { ...option, ...change } : option)),
  });
  const name = (label: string, fallback: string) => label.trim() || fallback;

  return <fieldset disabled={disabled} aria-describedby={`${prefix}-matrix-help${error ? ` ${prefix}-matrix-error` : ""}`} className="min-w-0 rounded-sm border border-border-subtle bg-surface-subtle p-4 sm:p-5">
    <legend className="text-sm font-semibold text-text-primary">Options matrix</legend>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 max-w-[60ch]">
        <p id={`${prefix}-matrix-help`} className="pt-1 text-xs leading-5 text-text-muted">{MATRIX_LIMITS.minOptions} to {MATRIX_LIMITS.maxOptions} options and {MATRIX_LIMITS.minCriteria} to {MATRIX_LIMITS.maxCriteria} criteria. Weights and scores run from 1 to 5; each total is weight × score, summed.</p>
      </div>
      <button type="button" onClick={onRemove} className={`${quiet} !text-danger`}><Trash2 size={13} aria-hidden="true" />Remove matrix</button>
    </div>

    <div className="mt-4 grid min-w-0 gap-5 lg:grid-cols-2">
      <div className="min-w-0">
        <SectionLabel as="h3">Criteria</SectionLabel>
        <ol className="mt-2 space-y-2">
          {value.criteria.map((criterion, index) => <li key={criterion.id} className="flex min-w-0 items-center gap-2">
            <input aria-label={`Criterion ${index + 1} name`} value={criterion.label} maxLength={120} placeholder={`Criterion ${index + 1}, for example cost`} onChange={(event) => setCriterion(criterion.id, { label: event.target.value })} className={field} />
            <label className="sr-only" htmlFor={`${prefix}-weight-${criterion.id}`}>Weight of {name(criterion.label, `criterion ${index + 1}`)}</label>
            <select id={`${prefix}-weight-${criterion.id}`} value={criterion.weight} onChange={(event) => setCriterion(criterion.id, { weight: Number(event.target.value) })} className={`${select} w-[6.5rem] shrink-0`}>
              {scale.map((weight) => <option key={weight} value={weight}>Weight {weight}</option>)}
            </select>
            <button type="button" onClick={() => removeCriterion(criterion.id)} disabled={value.criteria.length <= MATRIX_LIMITS.minCriteria} aria-label={`Remove ${name(criterion.label, `criterion ${index + 1}`)}`} className={`${quiet} shrink-0 !px-2`}><Trash2 size={14} aria-hidden="true" /></button>
          </li>)}
        </ol>
        <button type="button" onClick={addCriterion} disabled={value.criteria.length >= MATRIX_LIMITS.maxCriteria} className={`${quiet} mt-1`}><Plus size={13} aria-hidden="true" />Add criterion</button>
      </div>
      <div className="min-w-0">
        <SectionLabel as="h3">Options</SectionLabel>
        <ol className="mt-2 space-y-2">
          {value.options.map((option, index) => <li key={option.id} className="flex min-w-0 items-center gap-2">
            <input aria-label={`Option ${index + 1} name`} value={option.label} maxLength={200} placeholder={`Option ${index + 1}`} onChange={(event) => setOption(option.id, { label: event.target.value })} className={field} />
            <button type="button" onClick={() => removeOption(option.id)} disabled={value.options.length <= MATRIX_LIMITS.minOptions} aria-label={`Remove ${name(option.label, `option ${index + 1}`)}`} className={`${quiet} shrink-0 !px-2`}><Trash2 size={14} aria-hidden="true" /></button>
          </li>)}
        </ol>
        <button type="button" onClick={addOption} disabled={value.options.length >= MATRIX_LIMITS.maxOptions} className={`${quiet} mt-1`}><Plus size={13} aria-hidden="true" />Add option</button>
      </div>
    </div>

    <div className="mt-5 overflow-hidden rounded-sm border border-border-subtle bg-surface">
      <TableFrame label="Scores">
        <table className="w-full border-collapse text-base leading-[1.5]">
          <caption className="sr-only">Scores from 1 to 5 for each option and criterion, with totals and the chosen option</caption>
          <thead><tr>
            <th scope="col" className={head}>Option</th>
            {value.criteria.map((criterion, index) => <th key={criterion.id} scope="col" className={`${tableClasses.th} whitespace-nowrap`}>{name(criterion.label, `Criterion ${index + 1}`)} <span className="font-normal">×{criterion.weight}</span></th>)}
            <th scope="col" className={`${head} whitespace-nowrap !pr-0 text-right`}>Total</th>
            <th scope="col" className={tableClasses.th}>Chosen</th>
          </tr></thead>
          <tbody>
            {value.options.map((option, index) => {
              const label = name(option.label, `Option ${index + 1}`);
              return <tr key={option.id} className="border-t border-border-subtle">
                <th scope="row" className={`${tableClasses.td} max-w-[12rem] wrap-anywhere text-left font-medium text-text-primary`}>{label}</th>
                {value.criteria.map((criterion, criterionIndex) => <td key={criterion.id} className="px-4 py-2">
                  <select aria-label={`Score for ${label} on ${name(criterion.label, `criterion ${criterionIndex + 1}`)}`} value={option.scores[criterion.id] ?? DEFAULT_SCORE} onChange={(event) => setOption(option.id, { scores: { ...option.scores, [criterion.id]: Number(event.target.value) } })} className={`${select} w-[4.5rem]`}>
                    {scale.map((score) => <option key={score} value={score}>{score}</option>)}
                  </select>
                </td>)}
                <td className="px-4 py-2 text-right text-sm tabular-nums text-text-primary">{totals.get(option.id)?.total ?? 0}</td>
                <td className="px-4 py-2">
                  <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-xs text-text-secondary">
                    <input type="radio" name={`${prefix}-chosen`} checked={chosen === option.id} onChange={() => onChange({ ...value, chosenOptionId: option.id })} className="size-4 accent-[var(--color-brand-action)]" />
                    <span className="sr-only">Choose {label}</span>
                    {value.chosenOptionId === null && summary.highestOptionId === option.id ? <span aria-hidden="true">Highest</span> : null}
                  </label>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </TableFrame>
    </div>
    {summary.chosenOverHigher ? <p role="status" className="mt-2 text-xs text-attention-text">Chosen over a higher total.</p> : null}
    {error ? <p id={`${prefix}-matrix-error`} role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
  </fieldset>;
}

// The record's matrix, read-only: highest total first, the chosen option
// marked in words. Totals are recomputed from the stored scores with the same
// function the server uses.
// Set as the record's text is, flush with its column.
const head = "py-2.5 pr-5 text-left text-sm font-semibold leading-[1.5] text-text-primary";
const cell = "py-[13px] pr-5 align-top";

export function OptionsMatrixView({ value }: { value: unknown }) {
  const matrix = readMatrix(value);
  if (!matrix) return null;
  const summary = summarizeMatrix(matrix);
  const byId = new Map(matrix.options.map((option) => [option.id, option]));
  return <section aria-labelledby="options-matrix-heading" className="mt-5 min-w-0">
    <h3 id="options-matrix-heading" className="type-canopy-label m-0">Options matrix</h3>
    <p className="mt-1 text-xs text-text-secondary">Each total is weight × score (1 to 5), summed over the criteria. Highest first.</p>
    <div className="mt-3 border-b border-t-2 border-b-border border-t-text-primary">
      <TableFrame label="Options matrix">
        <table className="w-full border-collapse text-base leading-[1.5]">
          <caption className="sr-only">Options ranked by total score</caption>
          <thead><tr>
            <th scope="col" className={`${head} whitespace-nowrap`}>Rank</th>
            <th scope="col" className={head}>Option</th>
            {matrix.criteria.map((criterion) => <th key={criterion.id} scope="col" className={`${head} whitespace-nowrap`}>{criterion.label} <span className="font-normal">×{criterion.weight}</span></th>)}
            <th scope="col" className={`${head} whitespace-nowrap !pr-0 text-right`}>Total</th>
          </tr></thead>
          <tbody>
            {summary.ranked.map((ranked) => {
              const option = byId.get(ranked.id);
              const isChosen = summary.chosenOptionId === ranked.id;
              return <tr key={ranked.id} className="border-t border-border">
                <td className={`${cell} tabular-nums text-text-muted`}>{ranked.rank}</td>
                <th scope="row" className={`${cell} min-w-[10rem] text-left font-medium text-text-primary`}>
                  <span className="wrap-anywhere">{ranked.label}</span>
                  {isChosen ? <StatusPill tone="decided" className="ml-2 !py-px align-middle"><Check size={12} aria-hidden="true" />Chosen</StatusPill> : null}
                </th>
                {matrix.criteria.map((criterion) => <td key={criterion.id} className={`${cell} tabular-nums text-text-secondary`}>{option?.scores[criterion.id] ?? "–"}</td>)}
                <td className={`${cell} whitespace-nowrap !pr-0 text-right font-semibold tabular-nums text-text-primary`}>{ranked.total}<span className="font-normal text-text-muted"> / {summary.possibleTotal}</span></td>
              </tr>;
            })}
          </tbody>
        </table>
      </TableFrame>
    </div>
    {summary.chosenOverHigher ? <p className="mt-2 text-xs font-medium text-attention-text">Chosen over a higher total.</p> : null}
  </section>;
}
