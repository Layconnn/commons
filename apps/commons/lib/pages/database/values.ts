import {
  DATABASE_LIMITS,
  OPTION_COLORS,
  type DatabaseCell,
  type FilterOp,
  type PropertyDef,
  type PropertyType,
  type PropertyValue,
  type SelectOption,
} from "@repo/validators/database";

// Database values (knowledge FRD, FR-45 to FR-51; TDD, Client "Databases"):
// what each property type is called, which filters it takes, how a value is
// checked against its property, how values convert when a property changes
// type, and how a cell reads on screen. Pure, so the server
// (database.service.ts, database.query.ts) and the browser share one set of
// rules.

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  title: "Title",
  text: "Text",
  number: "Number",
  select: "Select",
  multiSelect: "Multi-select",
  person: "Person",
  date: "Date",
  checkbox: "Checkbox",
  url: "URL",
  decision: "Decision",
  createdTime: "Created time",
  lastEditedTime: "Last edited time",
};

// The types a member can add or change a property to (title is fixed).
export const ADDABLE_PROPERTY_TYPES: Exclude<PropertyType, "title">[] = [
  "text", "number", "select", "multiSelect", "person", "date", "checkbox", "url", "decision", "createdTime", "lastEditedTime",
];

// Properties a board can be grouped by (FR-49).
export const GROUPABLE_TYPES: readonly PropertyType[] = ["select", "person", "checkbox"];

export const isReadOnlyType = (type: PropertyType) => type === "createdTime" || type === "lastEditedTime";
export const hasOptions = (type: PropertyType) => type === "select" || type === "multiSelect";

// Operators per type (FR-48), in the order the filter menu lists them.
export const FILTER_OPS_BY_TYPE: Record<PropertyType, readonly FilterOp[]> = {
  title: ["contains", "is", "isEmpty"],
  text: ["contains", "is", "isEmpty"],
  url: ["contains", "is", "isEmpty"],
  number: ["eq", "neq", "lt", "gt", "isEmpty"],
  select: ["is", "isNot", "isEmpty"],
  multiSelect: ["contains", "isEmpty"],
  person: ["is", "isMe", "isEmpty"],
  date: ["before", "after", "on", "pastWeek", "nextWeek", "isEmpty"],
  checkbox: ["is"],
  decision: ["statusIs", "isEmpty"],
  createdTime: ["before", "after", "on", "pastWeek", "nextWeek"],
  lastEditedTime: ["before", "after", "on", "pastWeek", "nextWeek"],
};

export const FILTER_OP_LABELS: Record<FilterOp, string> = {
  contains: "contains",
  is: "is",
  isNot: "is not",
  isEmpty: "is empty",
  eq: "=",
  neq: "≠",
  lt: "<",
  gt: ">",
  before: "is before",
  after: "is after",
  on: "is on",
  pastWeek: "is in the past week",
  nextWeek: "is in the next week",
  isMe: "is me",
  statusIs: "status is",
};

// Operators that need no value.
export const VALUELESS_OPS: readonly FilterOp[] = ["isEmpty", "pastWeek", "nextWeek", "isMe"];

export const filterApplies = (type: PropertyType, op: FilterOp) => FILTER_OPS_BY_TYPE[type].includes(op);

export const DECISION_STATUS_LABELS = { PROPOSED: "Proposal", DECIDED: "Decided", SUPERSEDED: "Replaced" } as const;
export type DecisionStatusValue = keyof typeof DECISION_STATUS_LABELS;

// ---------------------------------------------------------------------------
// New properties and options
// ---------------------------------------------------------------------------

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

// A short id unique among the given ones ("p_k3j2x9").
export function newShortId(prefix: string, taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    let id = `${prefix}_`;
    for (let index = 0; index < 6; index += 1) id += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)];
    if (!used.has(id)) return id;
  }
}

// A property as first added: options for select types, a default format.
export function newProperty(name: string, type: Exclude<PropertyType, "title">, taken: Iterable<string>): PropertyDef {
  return {
    id: newShortId("p", taken),
    name: name.trim(),
    type,
    ...(hasOptions(type) ? { options: [] } : {}),
    ...(type === "number" ? { format: "plain" as const } : type === "date" ? { format: "date" as const } : {}),
  };
}

// The colour the next option gets, cycling through the palette.
export const nextOptionColor = (options: readonly SelectOption[]) => OPTION_COLORS[(options.length + 1) % OPTION_COLORS.length]!;

// ---------------------------------------------------------------------------
// Checking a value against its property
// ---------------------------------------------------------------------------

export type ValueCheck = { ok: true; value: PropertyValue | null } | { ok: false; message: string };

// The stored value for a cell, or why it is refused. Text that is only
// spaces clears the cell; a multi-select keeps each option once. People and
// decisions are checked against the workspace by the server.
export function checkValue(property: PropertyDef, value: PropertyValue | null): ValueCheck {
  if (value === null) return { ok: true, value: null };
  if (isReadOnlyType(property.type)) return { ok: false, message: `${property.name} is filled in automatically.` };
  const expected = property.type === "title" ? "text" : property.type;
  if (value.type !== expected) return { ok: false, message: `${property.name} takes a ${PROPERTY_TYPE_LABELS[property.type].toLowerCase()} value.` };
  const options = new Set((property.options ?? []).map((option) => option.id));
  switch (value.type) {
    case "text":
      if (property.type === "title" && value.value.length > 200) return { ok: false, message: "Titles can be up to 200 characters." };
      return { ok: true, value: value.value.trim() ? value : null };
    case "select":
      return options.has(value.value) ? { ok: true, value } : { ok: false, message: "Choose one of the property's options." };
    case "multiSelect": {
      const unique = [...new Set(value.value)];
      if (unique.some((id) => !options.has(id))) return { ok: false, message: "Choose the property's options." };
      return { ok: true, value: unique.length ? { type: "multiSelect", value: unique } : null };
    }
    case "date":
      return { ok: true, value: property.format === "dateTime" || !value.time ? value : { type: "date", value: value.value } };
    default:
      return { ok: true, value };
  }
}

// ---------------------------------------------------------------------------
// Changing a property's type (FR-45)
// ---------------------------------------------------------------------------

const NUMBER = /^[+-]?(\d+(\.\d+)?|\.\d+)$/;

function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(/,/g, "");
  if (!NUMBER.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function isWebAddress(text: string): boolean {
  if (!/^https?:\/\//i.test(text.trim())) return false;
  try {
    new URL(text.trim());
    return true;
  } catch {
    return false;
  }
}

// The text a value becomes when its property turns into text.
function asText(value: PropertyValue, options: readonly SelectOption[]): string | null {
  const label = (id: string) => options.find((option) => option.id === id)?.label ?? null;
  if (value.type === "text" || value.type === "url") return value.value;
  if (value.type === "number") return String(value.value);
  if (value.type === "select") return label(value.value);
  if (value.type === "multiSelect") return value.value.map(label).filter(Boolean).join(", ") || null;
  return null;
}

export type Retype = {
  // The property after the change (new options when text becomes a select).
  property: PropertyDef;
  convert: (value: PropertyValue | null) => PropertyValue | null;
};

// How a property and its values change type. Values convert between text and
// number, between text and URL, and among select, multi-select and text;
// everything else is cleared (the caller counts and confirms, FR-45).
// texts are the distinct text values, so text can become options.
export function planRetype(property: PropertyDef, type: Exclude<PropertyType, "title">, texts: readonly string[] = []): Retype {
  const from = property.type;
  const oldOptions = property.options ?? [];
  let options: SelectOption[] | undefined;
  if (hasOptions(type)) {
    if (hasOptions(from)) options = oldOptions;
    else if (from === "text") {
      options = [];
      const parts = type === "multiSelect" ? texts.flatMap((text) => text.split(",")) : [...texts];
      for (const part of parts) {
        const label = part.trim();
        if (!label || label.length > DATABASE_LIMITS.optionLabel || options.length >= DATABASE_LIMITS.options) continue;
        if (options.some((option) => option.label.toLowerCase() === label.toLowerCase())) continue;
        options.push({ id: newShortId("o", options.map((option) => option.id)), label, color: nextOptionColor(options) });
      }
    } else options = [];
  }
  const next: PropertyDef = {
    id: property.id,
    name: property.name,
    type,
    ...(options ? { options } : {}),
    ...(type === "number" ? { format: property.type === "number" && property.format ? property.format : "plain" as const }
      : type === "date" ? { format: property.type === "date" && property.format ? property.format : "date" as const } : {}),
  };
  const byLabel = (label: string) => options?.find((option) => option.label.toLowerCase() === label.trim().toLowerCase())?.id ?? null;

  const convert = (value: PropertyValue | null): PropertyValue | null => {
    if (value === null) return null;
    if (from === type) return value;
    if (isReadOnlyType(type)) return null;
    const text = asText(value, oldOptions);
    switch (type) {
      case "text":
        return text ? { type: "text", value: text.slice(0, DATABASE_LIMITS.text) } : null;
      case "number": {
        if (value.type !== "text") return null;
        const parsed = parseNumber(value.value);
        return parsed === null ? null : { type: "number", value: parsed };
      }
      case "url":
        return value.type === "text" && isWebAddress(value.value) ? { type: "url", value: value.value.trim() } : null;
      case "select": {
        if (value.type === "multiSelect") return value.value[0] ? { type: "select", value: value.value[0] } : null;
        if (value.type === "text") { const id = byLabel(value.value); return id ? { type: "select", value: id } : null; }
        return null;
      }
      case "multiSelect": {
        if (value.type === "select") return { type: "multiSelect", value: [value.value] };
        if (value.type === "text") {
          const ids = [...new Set(value.value.split(",").map(byLabel).filter((id): id is string => Boolean(id)))];
          return ids.length ? { type: "multiSelect", value: ids } : null;
        }
        return null;
      }
      default:
        return null;
    }
  };
  return { property: next, convert };
}

const RETYPE_NOUNS: Partial<Record<PropertyType, [string, string]>> = {
  number: ["a number", "numbers"],
  url: ["a web address", "web addresses"],
  select: ["an option", "options"],
  multiSelect: ["an option", "options"],
  text: ["text", "text"],
};

// "Changing Priority to Number clears 4 values that aren't numbers." (FRD, States and copy)
export function retypeNotice(name: string, type: PropertyType, cleared: number): string {
  const values = cleared === 1 ? "value" : "values";
  const head = `Changing ${name} to ${PROPERTY_TYPE_LABELS[type]} clears ${cleared.toLocaleString("en-US")} ${values}`;
  const noun = RETYPE_NOUNS[type];
  if (!noun || isReadOnlyType(type)) return `${head}.`;
  return `${head} that ${cleared === 1 ? `isn't ${noun[0]}` : `aren't ${noun[1]}`}.`;
}

// ---------------------------------------------------------------------------
// Showing a value
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "3 Apr 2027" for an ISO day.
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return `${date} ${MONTHS[month - 1]} ${year}`;
}

// "3 Apr 2027, 14:05" in the viewer's zone.
export function formatTime(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatNumber(value: number, format: PropertyDef["format"]): string {
  const shown = value.toLocaleString("en-US", { maximumFractionDigits: 6 });
  return format === "percent" ? `${shown}%` : shown;
}

export const optionOf = (property: PropertyDef, id: string) => property.options?.find((option) => option.id === id) ?? null;

// A cell as plain text: for screen readers, cards and sorting labels.
export function cellText(property: PropertyDef, cell: DatabaseCell | null | undefined): string {
  if (!cell) return "";
  switch (cell.type) {
    case "text":
    case "url":
      return cell.value;
    case "number":
      return formatNumber(cell.value, property.format);
    case "select":
      return optionOf(property, cell.value)?.label ?? "";
    case "multiSelect":
      return cell.value.map((id) => optionOf(property, id)?.label).filter(Boolean).join(", ");
    case "date":
      return cell.time ? `${formatDay(cell.value)}, ${cell.time}` : formatDay(cell.value);
    case "checkbox":
      return cell.value ? "Yes" : "No";
    case "personView":
      return cell.label;
    case "decisionView":
      return cell.question ? `${cell.question}${cell.status ? ` (${DECISION_STATUS_LABELS[cell.status]})` : ""}` : "Decision unavailable";
    case "time":
      return formatTime(cell.value);
    default:
      return "";
  }
}

// The colour classes of an option chip: a soft tint and a darker label, AA in
// both themes (the label always shows, never colour alone).
export const OPTION_CHIP_CLASSES: Record<SelectOption["color"], string> = {
  gray: "bg-surface-active text-text-primary",
  brown: "bg-[color-mix(in_srgb,#92400e_16%,transparent)] text-text-primary",
  orange: "bg-[color-mix(in_srgb,#ea580c_16%,transparent)] text-text-primary",
  yellow: "bg-[color-mix(in_srgb,#ca8a04_18%,transparent)] text-text-primary",
  green: "bg-[color-mix(in_srgb,#16a34a_16%,transparent)] text-text-primary",
  blue: "bg-[color-mix(in_srgb,#2563eb_16%,transparent)] text-text-primary",
  purple: "bg-[color-mix(in_srgb,#9333ea_16%,transparent)] text-text-primary",
  pink: "bg-[color-mix(in_srgb,#db2777_16%,transparent)] text-text-primary",
  red: "bg-[color-mix(in_srgb,#dc2626_16%,transparent)] text-text-primary",
};

export const OPTION_COLOR_LABELS: Record<SelectOption["color"], string> = {
  gray: "Gray", brown: "Brown", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red",
};
