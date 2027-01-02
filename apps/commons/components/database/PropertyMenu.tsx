"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, EyeOff, Filter, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { DATABASE_LIMITS, OPTION_COLORS, type PropertyDef, type PropertyType, type SelectOption } from "@repo/validators/database";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import type { DatabaseActions } from "@/hooks/useDatabase";
import {
  ADDABLE_PROPERTY_TYPES,
  OPTION_COLOR_LABELS,
  PROPERTY_TYPE_LABELS,
  hasOptions,
  newShortId,
  nextOptionColor,
} from "@/lib/pages/database/values";

import { OptionChip } from "./CellEditors";
import { compactFieldClasses, databaseError, fieldClasses, iconButtonClasses } from "./databaseUI";

// A column header's menu (knowledge FRD, F11 step 2; FR-45, FR-48): edit
// (name, type, format, options), sort, filter, hide and delete. Changing a
// type that would clear values asks first, with the server's count
// ("Changing Priority to Number clears 4 values that aren't numbers.").

type MenuProps = {
  databaseId: string;
  property: PropertyDef;
  canEdit: boolean;
  actions: DatabaseActions;
  // The header's visible content (name and type icon).
  children: ReactNode;
  onSort: (direction: "asc" | "desc") => void;
  onFilter: () => void;
  onHide: () => void;
};

const itemClasses = `${menuItemClasses} cursor-pointer`;

export function PropertyMenu({ databaseId, property, canEdit, actions, children, onSort, onFilter, onHide }: MenuProps) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const isTitle = property.type === "title";
  return <>
    <Menu.Root positioning={{ placement: "bottom-start", strategy: "fixed" }}>
      <Menu.Trigger asChild>
        <button type="button" tabIndex={-1} aria-label={`${property.name}, ${PROPERTY_TYPE_LABELS[property.type]}. Column menu`} className="flex min-h-9 pointer-coarse:min-h-11 w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-left text-xs font-medium text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
          {children}
        </button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-48 p-1`}>
            {canEdit ? <Menu.Item value="edit" onSelect={() => setDialog("edit")} unstyled className={itemClasses}><Pencil size={14} aria-hidden="true" /> Edit property</Menu.Item> : null}
            <Menu.Item value="asc" onSelect={() => onSort("asc")} unstyled className={itemClasses}><ArrowUpNarrowWide size={14} aria-hidden="true" /> Sort ascending</Menu.Item>
            <Menu.Item value="desc" onSelect={() => onSort("desc")} unstyled className={itemClasses}><ArrowDownWideNarrow size={14} aria-hidden="true" /> Sort descending</Menu.Item>
            <Menu.Item value="filter" onSelect={onFilter} unstyled className={itemClasses}><Filter size={14} aria-hidden="true" /> Filter</Menu.Item>
            {canEdit && !isTitle ? <Menu.Item value="hide" onSelect={onHide} unstyled className={itemClasses}><EyeOff size={14} aria-hidden="true" /> Hide in this view</Menu.Item> : null}
            {canEdit && !isTitle ? <Menu.Item value="delete" onSelect={() => setDialog("delete")} unstyled className={`${itemClasses} !text-danger`}><Trash2 size={14} aria-hidden="true" /> Delete property</Menu.Item> : null}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
    {dialog === "edit" ? <EditPropertyDialog databaseId={databaseId} property={property} actions={actions} onClose={() => setDialog(null)} /> : null}
    {dialog === "delete" ? <DeletePropertyDialog databaseId={databaseId} property={property} actions={actions} onClose={() => setDialog(null)} /> : null}
  </>;
}

// ---------------------------------------------------------------------------
// Options (select and multi-select)
// ---------------------------------------------------------------------------

export function OptionsEditor({ options, onChange }: { options: SelectOption[]; onChange: (options: SelectOption[]) => void }) {
  const update = (index: number, patch: Partial<SelectOption>) => onChange(options.map((option, at) => (at === index ? { ...option, ...patch } : option)));
  return <fieldset className="flex flex-col gap-2">
    <legend className="mb-1 text-sm font-medium text-text-primary">Options</legend>
    {options.length ? <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-1">
      {options.map((option, index) => <li key={option.id} className="flex items-center gap-1.5">
        <input
          aria-label={`Option ${index + 1} name`}
          value={option.label}
          maxLength={DATABASE_LIMITS.optionLabel}
          onChange={(event) => update(index, { label: event.target.value })}
          className={`${compactFieldClasses} flex-1`}
        />
        <select aria-label={`Option ${index + 1} colour`} value={option.color} onChange={(event) => update(index, { color: event.target.value as SelectOption["color"] })} className={`${compactFieldClasses} w-28`}>
          {OPTION_COLORS.map((color) => <option key={color} value={color}>{OPTION_COLOR_LABELS[color]}</option>)}
        </select>
        <span className="hidden w-20 sm:block"><OptionChip label={option.label || "Option"} color={option.color} /></span>
        <button type="button" aria-label={`Remove option ${option.label || index + 1}`} onClick={() => onChange(options.filter((_, at) => at !== index))} className={iconButtonClasses}><X size={14} aria-hidden="true" /></button>
      </li>)}
    </ul> : <p className="text-xs text-text-muted">No options yet.</p>}
    <div>
      <Button size="sm" variant="ghost" disabled={options.length >= DATABASE_LIMITS.options}
        onClick={() => onChange([...options, { id: newShortId("o", options.map((option) => option.id)), label: "", color: nextOptionColor(options) }])}>
        <Plus size={14} aria-hidden="true" /> Add option
      </Button>
    </div>
  </fieldset>;
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

const FORMAT_CHOICES: Partial<Record<PropertyType, { value: NonNullable<PropertyDef["format"]>; label: string }[]>> = {
  number: [{ value: "plain", label: "Number" }, { value: "percent", label: "Percent" }],
  date: [{ value: "date", label: "Date only" }, { value: "dateTime", label: "Date and time" }],
};

type EditableType = Exclude<PropertyType, "title">;

function EditPropertyDialog({ databaseId, property, actions, onClose }: { databaseId: string; property: PropertyDef; actions: DatabaseActions; onClose: () => void }) {
  const [name, setName] = useState(property.name);
  const [type, setType] = useState<PropertyType>(property.type);
  const [format, setFormat] = useState(property.format);
  const [options, setOptions] = useState<SelectOption[]>(property.options ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The server's count of values a type change clears, waiting for a yes.
  const [clearing, setClearing] = useState<string | null>(null);
  const isTitle = property.type === "title";
  const retyping = type !== property.type;

  const save = async (confirm = false) => {
    setBusy(true);
    setError(null);
    try {
      const trimmed = name.trim();
      if (!trimmed) { setError("Name the property."); return; }
      if (trimmed !== property.name) await actions.updateSchema.mutateAsync({ databaseId, change: { op: "rename", propertyId: property.id, name: trimmed } });
      if (!retyping && hasOptions(property.type)) {
        const cleaned = options.filter((option) => option.label.trim()).map((option) => ({ ...option, label: option.label.trim() }));
        if (JSON.stringify(cleaned) !== JSON.stringify(property.options ?? [])) {
          await actions.updateSchema.mutateAsync({ databaseId, change: { op: "setOptions", propertyId: property.id, options: cleaned } });
        }
      }
      if (retyping) {
        await actions.updateSchema.mutateAsync({ databaseId, change: { op: "retype", propertyId: property.id, type: type as EditableType, confirm } });
      } else if (format && format !== property.format) {
        await actions.updateSchema.mutateAsync({ databaseId, change: { op: "setFormat", propertyId: property.id, format } });
      }
      onClose();
    } catch (caught) {
      const failure = caught as { message: string; data?: { code?: string } | null };
      if (failure.data?.code === "CONFLICT" && retyping && !confirm) setClearing(failure.message);
      else setError(databaseError(failure, "Could not save the property. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  if (clearing) {
    return <Modal title="Change the type?" onClose={() => setClearing(null)} busy={busy} description={clearing}>
      <div className="flex justify-end gap-2">
        <Button onClick={() => setClearing(null)} disabled={busy}>Keep {PROPERTY_TYPE_LABELS[property.type]}</Button>
        <Button variant="danger" onClick={() => void save(true)} disabled={busy}>{busy ? "Changing..." : `Change to ${PROPERTY_TYPE_LABELS[type]}`}</Button>
      </div>
    </Modal>;
  }

  const formats = FORMAT_CHOICES[type];
  return <Modal title="Edit property" onClose={onClose} busy={busy}>
    <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">Name
        <input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} className={fieldClasses} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">Type
        <select value={type} disabled={isTitle} onChange={(event) => { setType(event.target.value as PropertyType); setFormat(undefined); }} className={fieldClasses}>
          {isTitle ? <option value="title">Title</option> : ADDABLE_PROPERTY_TYPES.map((choice) => <option key={choice} value={choice}>{PROPERTY_TYPE_LABELS[choice]}</option>)}
        </select>
      </label>
      {formats && !retyping ? <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">Format
        <select value={format ?? formats[0]!.value} onChange={(event) => setFormat(event.target.value as PropertyDef["format"])} className={fieldClasses}>
          {formats.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
        </select>
      </label> : null}
      {hasOptions(type) && !retyping ? <OptionsEditor options={options} onChange={setOptions} /> : null}
      {retyping ? <p className="text-xs leading-5 text-text-secondary">Values convert where they can (text and numbers, text and options); you&apos;ll be asked before any are cleared.</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
      </div>
    </form>
  </Modal>;
}

function DeletePropertyDialog({ databaseId, property, actions, onClose }: { databaseId: string; property: PropertyDef; actions: DatabaseActions; onClose: () => void }) {
  const remove = actions.updateSchema;
  const error = databaseError(remove.error, "Could not delete the property. Please try again.");
  return <Modal title={`Delete ${property.name}?`} onClose={onClose} busy={remove.isPending} description="Its value in every row is removed. Views stop filtering, sorting and grouping by it.">
    {error ? <p role="alert" className="mb-3 text-sm text-danger">{error}</p> : null}
    <div className="flex justify-end gap-2">
      <Button onClick={onClose} disabled={remove.isPending}>Cancel</Button>
      <Button variant="danger" disabled={remove.isPending}
        onClick={() => remove.mutate({ databaseId, change: { op: "delete", propertyId: property.id } }, { onSuccess: onClose })}>
        {remove.isPending ? "Deleting..." : "Delete property"}
      </Button>
    </div>
  </Modal>;
}

export function AddPropertyDialog({ databaseId, actions, count, onClose }: { databaseId: string; actions: DatabaseActions; count: number; onClose: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<EditableType>("text");
  const [options, setOptions] = useState<SelectOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = count >= DATABASE_LIMITS.properties;
  const submit = async () => {
    if (!name.trim() || full) return;
    setBusy(true);
    setError(null);
    try {
      const info = await actions.updateSchema.mutateAsync({ databaseId, change: { op: "add", name: name.trim(), type } });
      const cleaned = options.filter((option) => option.label.trim()).map((option) => ({ ...option, label: option.label.trim() }));
      const added = info.schema.properties.at(-1);
      if (added && hasOptions(type) && cleaned.length) {
        await actions.updateSchema.mutateAsync({ databaseId, change: { op: "setOptions", propertyId: added.id, options: cleaned } });
      }
      onClose();
    } catch (caught) {
      setError(databaseError(caught as { message: string; data?: { code?: string } | null }, "Could not add the property. Please try again."));
    } finally {
      setBusy(false);
    }
  };
  return <Modal title="Add a property" onClose={onClose} busy={busy} description={full ? `This database has ${DATABASE_LIMITS.properties} properties, the most it can hold.` : undefined}>
    <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">Name
        <input value={name} maxLength={60} required onChange={(event) => setName(event.target.value)} placeholder="Status, Owner, Due…" className={fieldClasses} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">Type
        <select value={type} onChange={(event) => setType(event.target.value as EditableType)} className={fieldClasses}>
          {ADDABLE_PROPERTY_TYPES.map((choice) => <option key={choice} value={choice}>{PROPERTY_TYPE_LABELS[choice]}</option>)}
        </select>
      </label>
      {hasOptions(type) ? <OptionsEditor options={options} onChange={setOptions} /> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || full || !name.trim()}>{busy ? "Adding..." : "Add property"}</Button>
      </div>
    </form>
  </Modal>;
}
