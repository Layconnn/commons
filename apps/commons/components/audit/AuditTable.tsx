"use client";

import { Bot, ChevronDown, Settings2 } from "lucide-react";
import Link from "next/link";
import { Fragment, useId, useState } from "react";

import type { AuditEntry } from "@repo/validators/enterprise";

import { UserAvatar } from "@/components/common/UserAvatar";
import { tableClasses } from "@/components/ui/Canopy";
import { viaLabel } from "@/lib/enterprise/audit-labels";

import { AuditDetails } from "./AuditDetails";

// The audit log's rows (H7 FRD, F5.1, FR-27): when, who (with their role at
// the time for admin events, or their role now), how, what happened with the
// item linked, and the details of admin events. One table: below 768 px each
// row stacks as a card with the same information, and explicit roles keep it
// a table for assistive technology.

const ROLE_LABELS: Readonly<Record<string, string>> = { OWNER: "Owner", ADMIN: "Admin", MEMBER: "Member", GUEST: "Guest" };

const dayFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hour12: false });

const chip = "inline-flex max-w-full items-center rounded-sm border border-border px-1.5 py-px text-xs text-text-secondary";

function Actor({ entry }: { entry: AuditEntry }) {
  const { actor, via } = entry;
  const role = actor.role ?? actor.roleNow;
  const Machine = via.kind === "SYSTEM" ? Settings2 : Bot;
  return <div className="flex min-w-0 items-start gap-2.5">
    {actor.id
      ? <UserAvatar name={actor.label} photo={actor.avatarKey} className="size-8 text-xs" />
      : <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-active text-text-secondary"><Machine size={14} /></span>}
    <div className="min-w-0">
      <span className="block wrap-anywhere font-medium text-text-primary">{actor.label}</span>
      <span className="mt-1 flex flex-wrap items-center gap-1">
        {role ? <span className={chip}>{ROLE_LABELS[role] ?? role}{actor.role ? null : <span className="whitespace-pre text-text-muted"> now</span>}</span> : null}
        {actor.guest && actor.emailDomain ? <span className="wrap-anywhere text-xs text-text-muted">{actor.emailDomain}</span> : null}
        {!role && actor.id ? <span className="text-xs text-text-muted">No longer a member</span> : null}
        {actor.teams.map((team) => <span key={team.id} className={`${chip} wrap-anywhere`}>@{team.handle}</span>)}
      </span>
    </div>
  </div>;
}

// The sentence after the actor's name, its item linked where it is named.
export function Sentence({ entry }: { entry: AuditEntry }) {
  const { label, href } = entry.target;
  const text = entry.sentence.charAt(0).toUpperCase() + entry.sentence.slice(1);
  if (!href) return <>{text}</>;
  const link = (children: string) => <Link href={href} className="font-medium text-brand-link underline-offset-2 hover:underline">{children}</Link>;
  const at = label ? text.lastIndexOf(label) : -1;
  // Some admin sentences name no item ("Turned on single sign-on"): all of it links.
  if (!label || at < 0) return link(text);
  return <>{text.slice(0, at)}{link(label)}{text.slice(at + label.length)}</>;
}

function Row({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const at = new Date(entry.at);
  const cell = `${tableClasses.td} @max-3xl:block @max-3xl:px-0 @max-3xl:py-0`;
  return <Fragment>
    <tr role="row" className={`${tableClasses.row} @max-3xl:flex @max-3xl:flex-col @max-3xl:gap-2.5 @max-3xl:px-0 @max-3xl:py-4`}>
      <td role="cell" className={`${cell} whitespace-nowrap`}>
        <time dateTime={at.toISOString()} className="text-text-primary">
          {dayFormat.format(at)}<span className="text-text-muted @max-3xl:ml-1.5 @3xl:block">{timeFormat.format(at)}</span>
        </time>
      </td>
      <td role="cell" className={cell}><Actor entry={entry} /></td>
      <td role="cell" className={`${cell} wrap-anywhere text-text-secondary`}><span className="@3xl:sr-only">How: </span>{viaLabel(entry.via.kind, entry.via.label)}</td>
      <td role="cell" className={`${cell} wrap-anywhere leading-6 text-text-secondary @3xl:py-3`}><Sentence entry={entry} /></td>
      <td role="cell" className={`${cell} @3xl:text-right ${entry.details ? "" : "@max-3xl:hidden"}`}>
        {entry.details ? <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex min-h-7 pointer-coarse:min-h-11 items-center gap-1 rounded-sm px-1.5 text-xs font-medium text-brand-link hover:bg-surface-hover @max-3xl:-ml-1.5"
        >
          Details<ChevronDown size={13} aria-hidden="true" className={`transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
        </button> : null}
      </td>
    </tr>
    {entry.details ? <tr role="row" id={detailsId} hidden={!open} className={open ? "@max-3xl:block" : undefined}>
      <td role="cell" colSpan={5} className="px-4 pb-4 @max-3xl:block @max-3xl:px-0">{open ? <AuditDetails details={entry.details} /> : null}</td>
    </tr> : null}
  </Fragment>;
}

export function AuditTable({ entries }: { entries: AuditEntry[] }) {
  const th = `${tableClasses.th} whitespace-nowrap`;
  // The columns need the room, not the window: beside the side menu a tablet has too little.
  return <div className="@container"><table role="table" className={`${tableClasses.table} wrap-break-word @max-3xl:block`}>
    <caption className="sr-only">Audit log, newest first</caption>
    <thead role="rowgroup" className="@max-3xl:sr-only">
      <tr role="row">
        <th role="columnheader" scope="col" className={`${th} w-[8.5rem]`}>Time</th>
        <th role="columnheader" scope="col" className={`${th} w-[24%]`}>Who</th>
        <th role="columnheader" scope="col" className={`${th} w-[16%]`}>How</th>
        <th role="columnheader" scope="col" className={th}>What happened</th>
        <th role="columnheader" scope="col" className={`${th} w-[7rem]`}><span className="sr-only">Details</span></th>
      </tr>
    </thead>
    <tbody role="rowgroup" className="@max-3xl:block">
      {entries.map((entry) => <Row key={`${entry.source}:${entry.id}`} entry={entry} />)}
    </tbody>
  </table></div>;
}
