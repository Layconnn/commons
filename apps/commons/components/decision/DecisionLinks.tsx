"use client";

import { Link2, Network, Search, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";

import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { Button } from "@/components/ui/Button";
import { useDebounced } from "@/hooks/useDebounced";
import { useDecisionLinks, useLinkActions, useLinkCandidates } from "@/hooks/useDecisionLinks";

// Links between decisions on the record page (signature depth FRD, F10,
// FR-29, FR-30): each link worded for this side ("Depends on", "Needed by"),
// with replaces and replaced by from supersession beside them. Stewards of
// either decision link and unlink; the server checks the same rule.

type Status = "PROPOSED" | "DECIDED" | "SUPERSEDED";
type Kind = "DEPENDS_ON" | "CONFLICTS_WITH" | "RELATES_TO" | "REPLACES" | "REPLACED_BY";
export type LinkItem = {
  id: string;
  kind: Kind;
  label: string;
  decision: { id: string; question: string; status: Status };
  linkId: string | null;
  canRemove: boolean;
};

// What the steward chooses, read from this decision. "Needed by" stores
// "the other depends on this one".
export type Relation = "DEPENDS_ON" | "NEEDED_BY" | "CONFLICTS_WITH" | "RELATES_TO";

export const RELATIONS: ReadonlyArray<{ value: Relation; label: string; sentence: string }> = [
  { value: "DEPENDS_ON", label: "Depends on", sentence: "This decision depends on" },
  { value: "NEEDED_BY", label: "Needed by", sentence: "This decision is needed by" },
  { value: "CONFLICTS_WITH", label: "Conflicts with", sentence: "This decision conflicts with" },
  { value: "RELATES_TO", label: "Related to", sentence: "This decision is related to" },
];

// One dialog at a time, so a fixed id is unique.
const SEARCH_ID = "link-decision-search";

// The order groups show in: what this needs, what needs it, then the rest.
const GROUP_ORDER = ["Depends on", "Needed by", "Conflicts with", "Related to", "Replaces", "Replaced by"];

export function linkInput(workspaceId: string, decisionId: string, otherId: string, relation: Relation) {
  if (relation === "NEEDED_BY") return { workspaceId, fromId: otherId, toId: decisionId, type: "DEPENDS_ON" as const };
  return { workspaceId, fromId: decisionId, toId: otherId, type: relation };
}

export function groupLinks(items: LinkItem[]) {
  const groups = new Map<string, LinkItem[]>();
  for (const item of items) groups.set(item.label, [...(groups.get(item.label) ?? []), item]);
  return [...groups.entries()].sort(([a], [b]) => GROUP_ORDER.indexOf(a) - GROUP_ORDER.indexOf(b));
}

function linkError(error: { data?: { code?: string } | null; message?: string } | null | undefined, fallback: string) {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "CONFLICT" || code === "BAD_REQUEST" || code === "NOT_FOUND") return error.message || fallback;
  if (code === "FORBIDDEN" || code === "UNAUTHORIZED") return "You can no longer change this decision's links.";
  if (code === "TOO_MANY_REQUESTS") return "Too many attempts. Please wait a moment and try again.";
  return fallback;
}

function LinkDialog({ workspaceId, decisionId, onClose }: { workspaceId: string; decisionId: string; onClose: () => void }) {
  const { add } = useLinkActions(workspaceId);
  const [relation, setRelation] = useState<Relation>("DEPENDS_ON");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<{ id: string; question: string } | null>(null);
  const [missing, setMissing] = useState(false);
  const searched = useDebounced(query, 250);
  const candidates = useLinkCandidates(workspaceId, decisionId, searched, true);
  const items = candidates.data?.items ?? [];
  const sentence = RELATIONS.find((item) => item.value === relation)!.sentence;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (add.isPending) return;
    if (!chosen) { setMissing(true); return; }
    add.mutate(linkInput(workspaceId, decisionId, chosen.id, relation), { onSuccess: onClose });
  };

  return <Modal title="Link a decision" description="Links show on both decisions and in the graph." onClose={onClose} busy={add.isPending} initialFocus={`#${SEARCH_ID}`}>
    <form onSubmit={submit} className="space-y-5">
      <fieldset>
        <legend className="text-sm font-semibold text-text-primary">How are they connected?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {RELATIONS.map((item) => <label key={item.value} className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-[9px] border px-3 text-[0.8125rem] font-medium focus-within:outline-2 focus-within:outline-focus-ring ${relation === item.value ? "border-brand-action bg-surface text-text-primary" : "border-border text-text-secondary hover:bg-surface-hover"}`}>
            <input type="radio" name="link-relation" value={item.value} checked={relation === item.value} onChange={() => { setRelation(item.value); add.reset(); }} className="size-4 accent-[var(--color-brand-action)]" />
            {item.label}
          </label>)}
        </div>
      </fieldset>
      <div>
        <label htmlFor={SEARCH_ID} className="text-sm font-semibold text-text-primary">Which decision?</label>
        <div className="relative mt-2">
          <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input id={SEARCH_ID} type="search" value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} placeholder="Search by question" autoComplete="off"
            className="w-full rounded-[10px] border border-control-border bg-surface py-2 pl-9 pr-3 text-sm text-text-primary focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25" />
        </div>
        {candidates.isLoading ? <div className="py-4"><LoadingState label="Loading decisions..." /></div> : null}
        {candidates.error ? <p role="alert" className="mt-3 text-sm text-danger">Could not load decisions.</p> : null}
        {candidates.data && !items.length ? <p className="mt-3 text-sm text-text-secondary">{searched.trim() ? "No decision matches that question." : "There are no other decisions in this workspace yet."}</p> : null}
        {items.length ? <fieldset className="mt-2">
          <legend className="sr-only">Decisions</legend>
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {items.map((item) => {
              const already = item.linked.includes(relation);
              return <li key={item.id}>
                <label className={`flex min-h-11 items-center gap-3 rounded-sm px-2 ${already ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:bg-surface-hover"}`}>
                  <input type="radio" name="link-decision" value={item.id} disabled={already} checked={chosen?.id === item.id} onChange={() => { setChosen({ id: item.id, question: item.question }); setMissing(false); add.reset(); }} className="size-4 shrink-0 accent-[var(--color-brand-action)]" />
                  <span className="min-w-0 flex-1 text-sm text-text-primary wrap-anywhere">{item.question}</span>
                  {already ? <span className="shrink-0 text-xs text-text-muted">Already linked</span> : <DecisionStatus status={item.status} />}
                </label>
              </li>;
            })}
          </ul>
        </fieldset> : null}
      </div>
      {chosen ? <p className="rounded-[10px] border-l-2 border-callout-line bg-callout px-3 py-2 text-sm text-text-secondary">{sentence} <strong className="font-medium text-text-primary wrap-anywhere">“{chosen.question}”</strong>.</p> : null}
      {missing ? <p role="alert" className="text-sm text-danger">Choose a decision to link.</p> : null}
      {add.error ? <p role="alert" className="text-sm text-danger wrap-anywhere">{linkError(add.error, "Could not link these decisions. Please try again.")}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={add.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={add.isPending}>{add.isPending ? "Linking..." : "Link decision"}</Button>
      </div>
    </form>
  </Modal>;
}

export function DecisionLinks({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  const links = useDecisionLinks(workspaceId, decisionId);
  const { remove } = useLinkActions(workspaceId);
  const [linking, setLinking] = useState(false);
  const linkButton = useRef<HTMLButtonElement>(null);
  const data = links.data;
  const items = (data?.items ?? []) as LinkItem[];

  return <section aria-labelledby="links-heading" className="mt-8 border-t border-border-subtle pt-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="links-heading" className="type-canopy-label m-0">{items.length ? `Links · ${items.length}` : "Links"}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/workspace/${workspaceId}/decisions/graph`} className="inline-flex min-h-9 items-center gap-2 rounded-[9px] px-3 text-[0.8125rem] font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"><Network size={15} aria-hidden="true" /> Open the graph</Link>
        {data?.viewer.canLink ? <Button ref={linkButton} variant="secondary" icon={<Link2 size={15} aria-hidden="true" />} onClick={() => { remove.reset(); setLinking(true); }}>Link a decision</Button> : null}
      </div>
    </div>
    {links.isLoading ? <div className="py-5"><LoadingState label="Loading links..." /></div> : null}
    {links.error && !data ? <div className="py-5"><ErrorState title="Could not load links" onRetry={() => void links.refetch()} retrying={links.isFetching} /></div> : null}
    {data && !items.length ? <p className="mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">{data.viewer.canLink ? "Link the decisions this one depends on, conflicts with or relates to, so the reasoning stays connected." : "No links yet."}</p> : null}
    {items.length ? <div className="mt-4 grid gap-x-8 gap-y-5 md:grid-cols-2">
      {groupLinks(items).map(([label, group]) => <div key={label} className="min-w-0">
        <h3 className="text-xs font-medium text-text-muted">{label}</h3>
        <ul aria-label={label} className="mt-1.5 divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface">
          {group.map((item) => <li key={item.id} className="flex min-w-0 items-center gap-3 px-3.5 py-2.5">
            <Link href={`/workspace/${workspaceId}/decisions/${item.decision.id}`} className="min-w-0 flex-1 text-sm font-medium text-text-primary wrap-anywhere hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{item.decision.question}</Link>
            <DecisionStatus status={item.decision.status} />
            {item.canRemove && item.linkId ? <button type="button" onClick={() => remove.mutate({ workspaceId, linkId: item.linkId! })} disabled={remove.isPending} aria-label={`Remove link: ${label} ${item.decision.question}`} title="Remove link"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-55"><X size={15} aria-hidden="true" /></button> : null}
          </li>)}
        </ul>
      </div>)}
    </div> : null}
    {remove.error ? <p role="alert" className="mt-3 text-sm text-danger">{linkError(remove.error, "Could not remove the link. Please try again.")}</p> : null}
    {linking && data?.viewer.canLink ? <LinkDialog workspaceId={workspaceId} decisionId={decisionId} onClose={() => { setLinking(false); requestAnimationFrame(() => linkButton.current?.focus()); }} /> : null}
  </section>;
}
