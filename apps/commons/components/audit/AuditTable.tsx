"use client";

import { ArrowUpRight, Bot, Settings2, UserSearch } from "lucide-react";
import Link from "next/link";

import type { AuditEntry } from "@repo/validators/enterprise";

import { UserAvatar } from "@/components/common/UserAvatar";
import { DataTable } from "@/components/ui/DataTable";
import { viaLabel } from "@/lib/enterprise/audit-labels";

import { AuditDetails } from "./AuditDetails";

// The audit log's rows (H7 FRD, F5.1, FR-27): who did what with the item
// linked, when, their role (at the time for admin events, or now) and how.
// View details has all of it and what admin events keep besides.

const ROLE_LABELS: Readonly<Record<string, string>> = { OWNER: "Owner", ADMIN: "Admin", MEMBER: "Member", GUEST: "Guest" };

const dayFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

function When({ at }: { at: AuditEntry["at"] }) {
  const date = new Date(at);
  return <time dateTime={date.toISOString()}>{dayFormat.format(date)}</time>;
}

function roleText({ actor }: AuditEntry): string {
  const role = actor.role ?? actor.roleNow;
  if (role) return `${ROLE_LABELS[role] ?? role}${actor.role ? "" : " now"}`;
  return actor.id ? "No longer a member" : "Commons";
}

// The role with a guest's organization and the person's teams.
const roleDetail = (entry: AuditEntry) => [
  roleText(entry),
  entry.actor.guest ? entry.actor.emailDomain : null,
  ...entry.actor.teams.map((team) => `@${team.handle}`),
].filter(Boolean).join(" · ");

function ActorPicture({ entry: { actor, via } }: { entry: AuditEntry }) {
  const Machine = via.kind === "SYSTEM" ? Settings2 : Bot;
  return actor.id
    ? <UserAvatar name={actor.label} photo={actor.avatarKey} className="size-8 text-xs" />
    : <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-active text-text-secondary"><Machine size={14} /></span>;
}

// The sentence after the actor's name, its item linked where it is named.
function Sentence({ entry }: { entry: AuditEntry }) {
  const { sentence: text, target: { label, href } } = entry;
  if (!href) return <>{text}</>;
  const link = (children: string) => <Link href={href} className="font-medium text-brand-link underline-offset-2 hover:underline">{children}</Link>;
  const at = label ? text.lastIndexOf(label) : -1;
  // Some admin sentences name no item ("turned on single sign-on"): all of it links.
  if (!label || at < 0) return link(text);
  return <>{text.slice(0, at)}{link(label)}{text.slice(at + label.length)}</>;
}

export function AuditTable({ entries, onPerson }: {
  entries: AuditEntry[];
  /** Shows only this person's entries. Missing for someone already chosen alone. */
  onPerson: (personId: string) => (() => void) | undefined;
}) {
  return <DataTable
    label="Audit log, newest first"
    rows={entries}
    rowKey={(entry) => `${entry.source}:${entry.id}`}
    rowName={(entry) => `${entry.actor.label} ${entry.sentence}`}
    columns={[
      { key: "what", header: "What happened", cell: (entry) => <span className="flex min-w-0 items-center gap-3">
        <ActorPicture entry={entry} />
        <span className="min-w-0 truncate text-text-secondary"><span className="font-semibold text-text-primary">{entry.actor.label}</span> <Sentence entry={entry} /></span>
      </span> },
      { key: "when", header: "When", width: "w-44", from: "sm", cell: (entry) => <When at={entry.at} /> },
      { key: "role", header: "Role", width: "w-36", from: "lg", cell: roleText, detail: roleDetail },
      { key: "how", header: "How", width: "w-32", from: "xl", cell: (entry) => viaLabel(entry.via.kind, entry.via.label) },
      { key: "more", header: "Changes", from: "details", cell: (entry) => entry.details ? <AuditDetails details={entry.details} /> : "Nothing else was recorded" },
    ]}
    details="button"
    actions={(entry) => {
      const show = entry.actor.id ? onPerson(entry.actor.id) : undefined;
      return [
        ...(entry.target.href ? [{ key: "open", label: "Open item", icon: ArrowUpRight, href: entry.target.href }] : []),
        ...(show ? [{ key: "person", label: "Show only this person", icon: UserSearch, onSelect: show }] : []),
      ];
    }}
  />;
}
