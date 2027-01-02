import { ACTION_VIAS, AUDIT_LOG_AREA_KEYS, type ActionVia, type AuditFilters, type AuditLogAreaKey } from "@repo/validators/enterprise";

import { AUDIT_LOG_AREAS } from "./audit-labels";

// The audit log's filters in the address (H7 FRD, F5.2, FR-28), so a view can
// be linked and the back button restores it. Defaults are left out, keys come
// in a fixed order, and unknown keys or values are dropped. Lists are
// comma-separated.
//
// Keys: people, team, area, action, item, via, when, from, to. `when` is a
// preset read against today; from and to are days, both included.

export const AUDIT_WHEN = ["today", "7d", "30d", "custom"] as const;
export type AuditWhen = (typeof AUDIT_WHEN)[number];

export const WHEN_LABELS: Readonly<Record<AuditWhen, string>> = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", custom: "Custom dates" };
export const VIA_LABELS: Readonly<Record<ActionVia, string>> = { APP: "App", API: "API", SCIM: "SCIM", IMPORT: "Import", AUTOMATION: "Automation", SYSTEM: "System" };
export const AREA_LABELS = Object.fromEntries(AUDIT_LOG_AREAS.map(({ key, label }) => [key, label])) as Record<AuditLogAreaKey, string>;

export type AuditView = {
  people: string[];
  team?: string;
  area?: AuditLogAreaKey;
  actions: string[];
  item?: string;
  via: ActionVia[];
  when?: AuditWhen;
  // "2027-01-03", only with when: "custom".
  from?: string;
  to?: string;
};

export const EMPTY_AUDIT_VIEW: AuditView = { people: [], actions: [], via: [] };

const CUID = /^c[a-z0-9]{20,32}$/;
const ACTION = /^[A-Z_]{3,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const list = (value: string | null, allowed: (item: string) => boolean, max: number) =>
  [...new Set((value ?? "").split(",").map((item) => item.trim()).filter((item) => item && allowed(item)))].slice(0, max);
const oneOf = <T extends string>(value: string | null, allowed: readonly T[]): T | undefined => allowed.find((item) => item === value);
const validDay = (value: string | null) => (value && DAY.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined);

export function parseAuditQuery(query: string): AuditView {
  const params = new URLSearchParams(query);
  const when = oneOf(params.get("when"), AUDIT_WHEN);
  const team = params.get("team");
  const item = params.get("item")?.trim().slice(0, 200);
  return {
    people: list(params.get("people"), (id) => CUID.test(id), 20),
    ...(team && CUID.test(team) ? { team } : {}),
    area: oneOf(params.get("area"), AUDIT_LOG_AREA_KEYS),
    actions: list(params.get("action"), (action) => ACTION.test(action), 50),
    ...(item ? { item } : {}),
    via: ACTION_VIAS.filter((via) => list(params.get("via"), () => true, 20).includes(via)),
    when,
    ...(when === "custom" ? { from: validDay(params.get("from")), to: validDay(params.get("to")) } : {}),
  };
}

// Without "?". The same view always gives the same address.
export function serializeAuditQuery(view: AuditView): string {
  const params = new URLSearchParams();
  if (view.people.length) params.set("people", view.people.join(","));
  if (view.team) params.set("team", view.team);
  if (view.area) params.set("area", view.area);
  if (view.actions.length) params.set("action", view.actions.join(","));
  if (view.item?.trim()) params.set("item", view.item.trim());
  if (view.via.length) params.set("via", view.via.join(","));
  if (view.when) params.set("when", view.when);
  if (view.when === "custom" && view.from) params.set("from", view.from);
  if (view.when === "custom" && view.to) params.set("to", view.to);
  return params.toString();
}

// Days are the reader's own: a day starts and ends at their midnight.
const startOfDay = (day: string) => new Date(`${day}T00:00:00`);
const endOfDay = (day: string) => new Date(`${day}T23:59:59.999`);

function daysAgo(days: number, now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
}

// What the server is asked for. Presets start at a midnight, so the same view
// keeps the same query all day.
export function auditFilters(view: AuditView, now = new Date()): AuditFilters {
  const from = view.when === "today" ? daysAgo(0, now) : view.when === "7d" ? daysAgo(6, now) : view.when === "30d" ? daysAgo(29, now)
    : view.when === "custom" && view.from ? startOfDay(view.from) : undefined;
  const to = view.when === "custom" && view.to ? endOfDay(view.to) : undefined;
  return {
    ...(view.people.length ? { people: view.people } : {}),
    ...(view.team ? { teamId: view.team } : {}),
    ...(view.area ? { area: view.area } : {}),
    ...(view.actions.length ? { actions: view.actions } : {}),
    ...(view.item?.trim() ? { item: view.item.trim() } : {}),
    ...(view.via.length ? { via: view.via } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}

export function activeAuditFilters(view: AuditView): number {
  return [view.people.length, view.team, view.area, view.actions.length, view.item?.trim(), view.via.length, view.when].filter(Boolean).length;
}

// "MEMBER_ROLE_CHANGED" → "Member role changed"; names keep their capitals.
const WORDS: Readonly<Record<string, string>> = { api: "API", sso: "SSO", scim: "SCIM", ai: "AI", github: "GitHub" };
export function actionLabel(action: string): string {
  const text = action.toLowerCase().split("_").map((word) => WORDS[word] ?? word).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// A changed value's name: "previousRole" → "Previous role", "maxUses" → "Max uses".
export function valueLabel(key: string): string {
  const text = key.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(" ").map((word) => WORDS[word] ?? word).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// A value in words; objects become "name: value" pairs.
export function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.map(valueText).join(", ") : "None";
  if (typeof value === "object") {
    const parts = Object.entries(value).map(([key, entry]) => `${valueLabel(key)}: ${valueText(entry)}`);
    return parts.length ? parts.join("; ") : "None";
  }
  return String(value);
}
