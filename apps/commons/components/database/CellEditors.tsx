"use client";

import { Check, ExternalLink } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import type { DatabaseCell, PropertyDef, PropertyValue } from "@repo/validators/database";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { floatPanelClasses } from "@/components/ui/overlay";
import type { DatabasePickers } from "@/hooks/useDatabase";
import { useMentionMembers } from "@/hooks/useMentionMembers";
import { DECISION_STATUS_LABELS, OPTION_CHIP_CLASSES, cellText, formatNumber, optionOf, type DecisionStatusValue } from "@/lib/pages/database/values";
import { ERROR_COPY } from "@/lib/pages/labels";

import { compactFieldClasses } from "./databaseUI";

// How a cell reads and how it is edited (knowledge FRD, F11, FR-45, FR-46,
// FR-51). Each property type has one display and one editor; the table, the
// board's cards and a row's properties all use them, so a value looks the
// same everywhere. Editors commit with Enter (or a choice), cancel with
// Escape, and hand the value to the caller, which saves it (setCell).

export const STATUS_TONES: Record<DecisionStatusValue, StatusTone> = { PROPOSED: "proposal", DECIDED: "decided", SUPERSEDED: "replaced" };

export function OptionChip({ label, color }: { label: string; color: keyof typeof OPTION_CHIP_CLASSES }) {
  return <span className={`inline-flex max-w-full items-center truncate rounded-md px-1.5 py-px text-xs font-medium ${OPTION_CHIP_CLASSES[color]}`}>{label}</span>;
}

export function DecisionStatus({ status }: { status: DecisionStatusValue }) {
  return <StatusPill tone={STATUS_TONES[status]}>{DECISION_STATUS_LABELS[status]}</StatusPill>;
}

// A value on screen. Empty cells render nothing (the cell's label says "empty").
export function CellDisplay({ property, cell, oneLine = false }: { property: PropertyDef; cell: DatabaseCell | null | undefined; oneLine?: boolean }) {
  if (!cell) return null;
  switch (cell.type) {
    case "select": {
      const option = optionOf(property, cell.value);
      return option ? <OptionChip label={option.label} color={option.color} /> : null;
    }
    case "multiSelect":
      return <span className={oneLine ? "block truncate [&>*+*]:ml-1" : "flex flex-wrap gap-1"}>
        {cell.value.map((id) => {
          const option = optionOf(property, id);
          return option ? <OptionChip key={id} label={option.label} color={option.color} /> : null;
        })}
      </span>;
    case "checkbox":
      return <span className={`grid size-4 place-items-center rounded border ${cell.value ? "border-brand-action bg-brand-action text-on-brand-action" : "border-control-border"}`}>
        {cell.value ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}
        <span className="sr-only">{cell.value ? "Yes" : "No"}</span>
      </span>;
    case "url":
      return <a href={cell.value} target="_blank" rel="noopener noreferrer" tabIndex={-1} className="inline-flex max-w-full items-center gap-1 truncate text-brand-link underline-offset-2 hover:underline" onClick={(event) => event.stopPropagation()}>
        <span className="truncate">{cell.value.replace(/^https?:\/\//i, "")}</span><ExternalLink size={12} aria-hidden="true" className="shrink-0" />
      </a>;
    case "number":
      return <span className="block text-right tabular-nums">{formatNumber(cell.value, property.format)}</span>;
    case "personView":
      return <span className="inline-flex max-w-full items-center gap-1.5">
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-active text-xs font-semibold text-text-secondary">{cell.label.slice(0, 1).toUpperCase()}</span>
        <span className="truncate">{cell.label}</span>
      </span>;
    case "decisionView":
      if (!cell.status || !cell.question) return <span className="text-text-muted">{ERROR_COPY.decisionDeleted}</span>;
      return <span className="inline-flex max-w-full items-center gap-1.5">
        <DecisionStatus status={cell.status} />
        <span className="truncate">{cell.question}</span>
      </span>;
    default:
      return <span className="block truncate">{cellText(property, cell)}</span>;
  }
}

export type CellEditorProps = {
  property: PropertyDef;
  cell: DatabaseCell | null | undefined;
  // The row's title, for the title property.
  title?: string;
  pickers: DatabasePickers;
  onCommit: (value: PropertyValue | null) => void;
  onCancel: () => void;
};

const panelClasses = `${floatPanelClasses} absolute left-0 top-full z-30 mt-1 flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-2 p-2.5`;

function cancelOnEscape(onCancel: () => void) {
  return (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); }
  };
}

// A one-line text, number or address field.
function TextEditor({ property, cell, title, onCommit, onCancel }: CellEditorProps) {
  const initial = property.type === "title" ? title ?? ""
    : cell?.type === "number" ? String(cell.value)
      : cell?.type === "text" || cell?.type === "url" ? cell.value : "";
  const [draft, setDraft] = useState(initial);
  const [done, setDone] = useState(false);
  const commit = () => {
    if (done) return;
    setDone(true);
    const text = draft.trim();
    if (text === initial.trim()) return onCancel();
    if (!text) return onCommit(null);
    if (property.type === "number") {
      const parsed = Number(text.replace(/,/g, ""));
      return Number.isFinite(parsed) ? onCommit({ type: "number", value: parsed }) : onCancel();
    }
    if (property.type === "url") return onCommit({ type: "url", value: text });
    return onCommit({ type: "text", value: property.type === "title" ? text : draft });
  };
  return <input
    autoFocus
    aria-label={property.name}
    type={property.type === "number" ? "text" : property.type === "url" ? "url" : "text"}
    inputMode={property.type === "number" ? "decimal" : undefined}
    value={draft}
    maxLength={property.type === "title" ? 200 : 2000}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={commit}
    onKeyDown={(event) => {
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); commit(); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDone(true); onCancel(); }
      else event.stopPropagation();
    }}
    className={`${compactFieldClasses} w-full`}
  />;
}

function SelectEditor({ property, cell, onCommit, onCancel }: CellEditorProps) {
  const current = cell?.type === "select" ? cell.value : "";
  return <select
    autoFocus
    aria-label={property.name}
    defaultValue={current}
    onChange={(event) => onCommit(event.target.value ? { type: "select", value: event.target.value } : null)}
    onBlur={onCancel}
    onKeyDown={(event) => { event.stopPropagation(); cancelOnEscape(onCancel)(event); }}
    className={`${compactFieldClasses} w-full`}
  >
    <option value="">No value</option>
    {(property.options ?? []).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
  </select>;
}

function MultiSelectEditor({ property, cell, onCommit, onCancel }: CellEditorProps) {
  const [chosen, setChosen] = useState<string[]>(cell?.type === "multiSelect" ? cell.value : []);
  const options = property.options ?? [];
  return <div role="group" aria-label={property.name} className={panelClasses} onKeyDown={(event) => { event.stopPropagation(); cancelOnEscape(onCancel)(event); }}>
    {options.length ? <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
      {options.map((option, index) => <li key={option.id}>
        <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1.5 hover:bg-surface-hover">
          <input
            type="checkbox"
            autoFocus={index === 0}
            checked={chosen.includes(option.id)}
            onChange={(event) => setChosen((list) => event.target.checked ? [...list, option.id] : list.filter((id) => id !== option.id))}
          />
          <OptionChip label={option.label} color={option.color} />
        </label>
      </li>)}
    </ul> : <p className="px-1.5 text-xs text-text-muted">No options yet. Add some from the column&apos;s menu.</p>}
    <div className="flex justify-end gap-1.5">
      <button type="button" onClick={onCancel} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2.5 text-xs text-text-secondary hover:bg-surface-hover">Cancel</button>
      <button type="button" autoFocus={!options.length} onClick={() => onCommit(chosen.length ? { type: "multiSelect", value: chosen } : null)} className="min-h-9 pointer-coarse:min-h-11 rounded-lg bg-brand-action px-2.5 text-xs font-medium text-on-brand-action hover:bg-brand-action-hover">Done</button>
    </div>
  </div>;
}

// People: the viewer and members found by name or username as you type.
function PersonEditor({ property, cell, pickers, onCommit, onCancel }: CellEditorProps) {
  const [query, setQuery] = useState("");
  const search = query.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 30);
  const found = useMentionMembers(pickers.workspaceId, search, Boolean(search));
  const current = cell?.type === "personView" ? cell.value : null;
  const wanted = query.trim().toLowerCase();
  const people = search
    ? [
      ...pickers.members.filter((member) => member.id === pickers.meId && `${member.label} ${member.username}`.toLowerCase().includes(wanted)),
      ...(found.data ?? []).map((member) => ({ id: member.id, label: member.name?.trim() || member.username, username: member.username })),
    ]
    : pickers.members;
  return <div role="group" aria-label={property.name} className={panelClasses} onKeyDown={(event) => { event.stopPropagation(); cancelOnEscape(onCancel)(event); }}>
    <input
      autoFocus
      type="search"
      aria-label="Find a member"
      placeholder="Find a member"
      value={query}
      onChange={(event) => setQuery(event.target.value)}
      className={compactFieldClasses}
    />
    <ul className="flex max-h-60 flex-col gap-0.5 overflow-y-auto" aria-label="Members">
      {people.map((member) => <li key={member.id}>
        <button
          type="button"
          aria-pressed={member.id === current}
          onClick={() => onCommit({ type: "person", value: member.id })}
          className="flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring aria-pressed:bg-surface-active"
        >
          <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-active text-xs font-semibold text-text-secondary">{member.label.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 truncate">{member.label}{member.id === pickers.meId ? " (you)" : ""}</span>
          <span className="ml-auto shrink-0 text-xs text-text-muted">@{member.username}</span>
        </button>
      </li>)}
      {!people.length ? <li className="px-1.5 py-2 text-xs text-text-muted">{found.isFetching ? "Searching…" : "No members match."}</li> : null}
    </ul>
    <div className="flex justify-between gap-1.5">
      <button type="button" onClick={() => onCommit(null)} disabled={!current} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2.5 text-xs text-text-secondary hover:bg-surface-hover disabled:opacity-50">Clear</button>
      <button type="button" onClick={onCancel} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2.5 text-xs text-text-secondary hover:bg-surface-hover">Cancel</button>
    </div>
  </div>;
}

function DateEditor({ property, cell, onCommit, onCancel }: CellEditorProps) {
  const [day, setDay] = useState(cell?.type === "date" ? cell.value : "");
  const [time, setTime] = useState(cell?.type === "date" ? cell.time ?? "" : "");
  const withTime = property.format === "dateTime";
  const save = () => onCommit(day ? { type: "date", value: day, ...(withTime && time ? { time } : {}) } : null);
  return <form
    aria-label={property.name}
    className={panelClasses}
    onSubmit={(event) => { event.preventDefault(); save(); }}
    onKeyDown={(event) => { event.stopPropagation(); cancelOnEscape(onCancel)(event); }}
  >
    <label className="flex flex-col gap-1 text-xs text-text-secondary">Date
      <input autoFocus type="date" value={day} onChange={(event) => setDay(event.target.value)} className={compactFieldClasses} />
    </label>
    {withTime ? <label className="flex flex-col gap-1 text-xs text-text-secondary">Time (optional)
      <input type="time" value={time} onChange={(event) => setTime(event.target.value)} className={compactFieldClasses} />
    </label> : null}
    <div className="flex justify-between gap-1.5">
      <button type="button" onClick={() => onCommit(null)} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2.5 text-xs text-text-secondary hover:bg-surface-hover">Clear</button>
      <span className="flex gap-1.5">
        <button type="button" onClick={onCancel} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2.5 text-xs text-text-secondary hover:bg-surface-hover">Cancel</button>
        <button type="submit" className="min-h-9 pointer-coarse:min-h-11 rounded-lg bg-brand-action px-2.5 text-xs font-medium text-on-brand-action hover:bg-brand-action-hover">Done</button>
      </span>
    </div>
  </form>;
}

// The decision picker (FR-51): the workspace's recent decisions, searchable.
function DecisionEditor({ property, cell, pickers, onCommit, onCancel }: CellEditorProps) {
  const [query, setQuery] = useState("");
  const current = cell?.type === "decisionView" ? cell.value : null;
  const wanted = query.trim().toLowerCase();
  const shown = pickers.decisions.filter((decision) => !wanted || decision.question.toLowerCase().includes(wanted)).slice(0, 30);
  return <div role="group" aria-label={property.name} className={panelClasses} onKeyDown={(event) => { event.stopPropagation(); cancelOnEscape(onCancel)(event); }}>
    <input
      autoFocus
      type="search"
      aria-label="Find a decision"
      placeholder="Find a decision"
      value={query}
      onChange={(event) => setQuery(event.target.value)}
      className={compactFieldClasses}
    />
    <ul className="flex max-h-60 flex-col gap-0.5 overflow-y-auto" aria-label="Decisions">
      {shown.map((decision) => <li key={decision.id}>
        <button
          type="button"
          aria-pressed={decision.id === current}
          onClick={() => onCommit({ type: "decision", value: decision.id })}
          className="flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring aria-pressed:bg-surface-active"
        >
          <DecisionStatus status={decision.status} />
          <span className="min-w-0 truncate">{decision.question}</span>
        </button>
      </li>)}
      {!shown.length ? <li className="px-1.5 py-2 text-xs text-text-muted">No decisions match.</li> : null}
    </ul>
    <div className="flex justify-between gap-1.5">
      <button type="button" onClick={() => onCommit(null)} disabled={!current} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2.5 text-xs text-text-secondary hover:bg-surface-hover disabled:opacity-50">Clear</button>
      <button type="button" onClick={onCancel} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2.5 text-xs text-text-secondary hover:bg-surface-hover">Cancel</button>
    </div>
  </div>;
}

// The editor for a property's type. Checkboxes toggle without one, and the
// computed times are read-only.
export function CellEditor(props: CellEditorProps) {
  switch (props.property.type) {
    case "title":
    case "text":
    case "number":
    case "url":
      return <TextEditor {...props} />;
    case "select":
      return <SelectEditor {...props} />;
    case "multiSelect":
      return <MultiSelectEditor {...props} />;
    case "person":
      return <PersonEditor {...props} />;
    case "date":
      return <DateEditor {...props} />;
    case "decision":
      return <DecisionEditor {...props} />;
    default:
      return null;
  }
}

// Whether a type edits through a floating panel (the cell keeps its value shown).
export const editsInPanel = (type: PropertyDef["type"]) => type === "multiSelect" || type === "date" || type === "decision" || type === "person";
