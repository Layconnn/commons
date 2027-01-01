"use client";

import type { ReactNode } from "react";
import { changePremiseInputSchema } from "@repo/validators/premise";

import { fieldClasses } from "./shared";

// The three things a changed answer needs, all required (FR-21, FR-26).
export type ChangeValues = { changedOn: string; summary: string; sourceUrl: string };
export type ChangeProblems = Partial<Record<keyof ChangeValues, string>>;

const fields = changePremiseInputSchema.pick({ changedOn: true, summary: true, sourceUrl: true });
const ASK: Record<keyof ChangeValues, string> = { changedOn: "Choose the day it changed.", summary: "Say in one sentence what changed.", sourceUrl: "Give the address of the source. It starts with https://" };

export function checkChange(values: ChangeValues): { values: ChangeValues | null; problems: ChangeProblems } {
  const parsed = fields.safeParse(values);
  if (parsed.success) return { values: parsed.data, problems: {} };
  const problems: ChangeProblems = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof ChangeValues;
    // The day's own messages say what is wrong with it; the others would be the library's.
    problems[key] ??= key === "changedOn" && values.changedOn ? issue.message : ASK[key];
  }
  return { values: null, problems };
}

// `id` starts the ids of the three fields, so the page can move to one.
export const firstProblem = (problems: ChangeProblems) => (["changedOn", "summary", "sourceUrl"] as const).find((key) => problems[key]);

export function ChangeFields({ id, values, problems, onChange }: { id: string; values: ChangeValues; problems: ChangeProblems; onChange: (values: ChangeValues) => void }) {
  const field = (key: keyof ChangeValues, label: string, hint: string, control: (props: { id: string; value: string; "aria-required": true; "aria-invalid": true | undefined; "aria-describedby": string; className: string; onChange: (event: { target: { value: string } }) => void }) => ReactNode) => <div>
    <label htmlFor={`${id}-${key}`} className="text-sm font-semibold text-text-primary">{label}</label>
    {control({
      id: `${id}-${key}`, value: values[key], "aria-required": true, "aria-invalid": problems[key] ? true : undefined,
      "aria-describedby": `${id}-${key}-hint${problems[key] ? ` ${id}-${key}-problem` : ""}`, className: fieldClasses,
      onChange: (event) => onChange({ ...values, [key]: event.target.value }),
    })}
    <p id={`${id}-${key}-hint`} className="mt-1 text-xs text-text-muted">{hint}</p>
    {problems[key] ? <p id={`${id}-${key}-problem`} role="alert" className="mt-1 text-sm text-danger">{problems[key]}</p> : null}
  </div>;
  return <div className="grid gap-4">
    {field("changedOn", "The day it changed", "As the source gives it.", (props) => <input type="date" max={new Date().toISOString().slice(0, 10)} {...props} />)}
    {field("summary", "What changed, in one sentence", "Everyone can read this.", (props) => <textarea rows={2} maxLength={300} {...props} />)}
    {field("sourceUrl", "The source", "The project's own page, not a news story about it.", (props) => <input type="url" inputMode="url" maxLength={500} {...props} />)}
  </div>;
}
