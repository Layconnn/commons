"use client";

import { MessagesSquare, Search } from "lucide-react";

import { AI_COPY } from "@/lib/ai/labels";
import { ButtonLink } from "@/components/ui/Button";

// Not found (H6 FRD, F4.3, FR-29): "Commons doesn't have a record of that
// yet." with Search instead (search with the question) and Ask the team (a
// new discussion with the question as its title), and the FR-30 notice when
// private sources the member could read were left out on free terms.
const DISCUSSION_TITLE_MAX = 120;

export function askTheTeamHref(workspaceId: string, question: string): string {
  const title = question.replace(/\s+/g, " ").trim().slice(0, DISCUSSION_TITLE_MAX);
  return `/workspace/${encodeURIComponent(workspaceId)}/discussions?title=${encodeURIComponent(title)}#new-discussion`;
}

export function AskNotFound({ workspaceId, question, skippedPrivate = 0 }: { workspaceId: string; question: string; skippedPrivate?: number }) {
  return <div className="min-w-0 border-l-2 border-border pl-4 sm:pl-5">
    <p className="m-0 text-[0.9375rem] font-medium leading-7 text-text-primary">{AI_COPY.notFound}</p>
    <p className="m-0 mt-0.5 text-[0.8125rem] leading-6 text-text-secondary">Try other words, look through search, or ask your team so the answer becomes part of the record.</p>
    {skippedPrivate > 0 ? <p className="m-0 mt-2 text-[0.8125rem] leading-6 text-text-muted">{AI_COPY.freeTermsPrivate}</p> : null}
    <div className="mt-3 flex flex-wrap gap-2">
      <ButtonLink href={`/search?q=${encodeURIComponent(question.trim())}`} variant="secondary" size="sm" icon={<Search size={14} aria-hidden="true" />}>Search instead</ButtonLink>
      <ButtonLink href={askTheTeamHref(workspaceId, question)} variant="secondary" size="sm" icon={<MessagesSquare size={14} aria-hidden="true" />}>Ask the team</ButtonLink>
    </div>
  </div>;
}
