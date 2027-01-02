"use client";

import Link from "next/link";

import { DecisionDay } from "@/components/decision/decisionUI";
import { rows, sideHeading } from "@/components/decision/recordStyles";
import { DraftDecisionAction } from "@/components/intelligence/draft/DraftDecisionAction";
import { RemindMeItem } from "@/components/scheduling/RemindMeItem";
import { Button } from "@/components/ui/Button";
import { formatBytes } from "@/hooks/useAttachments";
import { useDiscussionContext } from "@/hooks/useDiscussion";
import { usePinnedReplies } from "@/hooks/usePins";
import { resolveUserIdentity } from "@/lib/user-identity";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const heading = `${sideHeading} mb-3`;
const sideLink = "wrap-anywhere text-text-primary underline decoration-1 underline-offset-4 hover:decoration-2";

// Where a decision stands, in words under its title.
function Standing({ decision }: { decision: { status: string; createdAt: Date | string } }) {
  if (decision.status === "PROPOSED") return <span className="block text-sm leading-[1.6] text-text-secondary">Proposed on <DecisionDay value={decision.createdAt} /></span>;
  if (decision.status === "DECIDED") return <span className="block text-sm font-semibold leading-[1.6] text-success">Decided</span>;
  return <span className="block text-sm leading-[1.6] text-text-secondary">{decision.status === "SUPERSEDED" ? "Replaced" : decision.status}</span>;
}

type PanelFile = { id: string; fileName: string; size: number };

// What is around the discussion (arch redesign FRD, FR-28): the decisions it
// led to, who took part, its files and pinned replies. Beside the thread from
// 1080 px, under it below that.
export function DiscussionContext({ workspaceId, discussionId, files, canPropose, onPropose }: {
  workspaceId: string;
  discussionId: string;
  files: PanelFile[];
  canPropose: boolean;
  onPropose: () => void;
}) {
  const context = useDiscussionContext(workspaceId, discussionId);
  const pins = usePinnedReplies(workspaceId, discussionId);
  const decisions = context.data?.decisions ?? [];
  const people = context.data?.people ?? [];
  const pinned = pins.data?.items ?? [];

  return <aside aria-label="About this discussion" className="canopy-rise flex min-w-0 flex-col gap-[34px] border-border min-[1080px]:border-l min-[1080px]:pl-10">
    <section aria-labelledby="panel-decision-heading">
      <h2 id="panel-decision-heading" className={heading}>Decisions</h2>
      {decisions.length ? <ul className={rows}>
        {decisions.map((decision) => <li key={decision.id} className="py-3">
          <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className={sideLink}>{decision.question}</Link>
          <Standing decision={decision} />
        </li>)}
      </ul> : context.data ? <div className="border-t border-border pt-3 text-text-secondary">
        <p>No decision yet. When the thread agrees, propose one and keep the reasoning attached.</p>
        {canPropose ? <Button variant="secondary" size="sm" className="mt-3" onClick={onPropose}>Propose a decision</Button> : null}
      </div> : <span aria-hidden="true" className="block h-20 animate-pulse rounded-sm bg-surface-active motion-reduce:animate-none" />}
      {/* H6 slots (discussion actions): intelligence rows fill their own component's body. */}
      <div className="mt-3 empty:hidden"><DraftDecisionAction workspaceId={workspaceId} source={{ kind: "discussion", id: discussionId }} variant="button" /></div>
      {/* /H6 slots */}
    </section>

    <section aria-labelledby="panel-people-heading">
      <h2 id="panel-people-heading" className={heading}>People</h2>
      {context.error ? <p className="text-text-secondary">People are unavailable right now.</p> : null}
      {people.length ? <ul className={rows}>
        {people.map((person) => <li key={person.id} className="flex min-w-0 items-baseline gap-3 py-2.5">
          <span className="min-w-0 flex-1 truncate text-text-primary">{resolveUserIdentity(person).label}</span>
          <span className="shrink-0 text-sm text-text-secondary">{person.author ? "Author" : plural(person.replies, "reply", "replies")}</span>
        </li>)}
      </ul> : null}
      {context.data?.morePeople ? <p className="border-t border-border pt-2.5 text-sm text-text-secondary">and {plural(context.data.morePeople, "other")}</p> : null}
    </section>

    {files.length ? <section aria-labelledby="panel-files-heading">
      <h2 id="panel-files-heading" className={heading}>Files</h2>
      <ul className={rows}>
        {files.map((file) => <li key={file.id} className="flex min-w-0 items-baseline gap-3 py-2.5">
          <a href={`/api/files/${file.id}`} className={`min-w-0 flex-1 ${sideLink}`}>{file.fileName}</a>
          <span className="shrink-0 text-sm text-text-secondary">{formatBytes(file.size)}</span>
        </li>)}
      </ul>
    </section> : null}

    {pinned.length ? <section aria-labelledby="pinned-heading">
      <h2 id="pinned-heading" className={heading}>Pinned</h2>
      <ul className={rows}>
        {pinned.map((item) => <li key={item.commentId} className="py-3">
          <a href={`#comment-${item.commentId}`} className="block text-text-primary underline-offset-4 hover:underline">
            &ldquo;<span className="wrap-anywhere">{item.excerpt || "(no text)"}</span>&rdquo; <span className="text-sm text-text-secondary">{item.author}</span>
          </a>
          {item.pinnedBy ? <p className="mt-0.5 text-sm text-text-secondary">Pinned by {item.pinnedBy}</p> : null}
        </li>)}
      </ul>
    </section> : null}

    {/* H3 slots (discussion actions): real-time rows replace their own placeholder with one line. */}
    <div><RemindMeItem workspaceId={workspaceId} target={{ discussionId }} variant="button" /></div>
    {/* /H3 slots */}
  </aside>;
}
