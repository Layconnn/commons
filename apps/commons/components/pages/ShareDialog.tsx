"use client";

import { Globe2, Lock, LockKeyhole, X } from "lucide-react";
import { useId, useState } from "react";

import { PAGE_EDITORS_MAX, type PageAccessLevel, type PageMeta } from "@repo/validators/page";
import { Modal } from "@/components/common/Modal";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { overlayLabelClasses } from "@/components/ui/overlay";
import { useAuth } from "@/hooks/useAuth";
import { useMentionMembers } from "@/hooks/useMentionMembers";
import { usePageActions } from "@/hooks/usePage";
import { ACCESS_LABELS, accessExplanation, BADGE_COPY } from "@/lib/pages/labels";

import { ACCESS_ORDER, fieldClasses, pageError } from "./pageUI";

// Share and access (knowledge FRD, F3, FR-5 to FR-7): the access level with
// a line about each, the owner, and a Locked page's editors. Changes apply
// at once and reach other tabs live (page.changed). Only the owner or a
// manager changes anything; only the creator makes a page Private, and a
// private page offers "Publish to workspace". Every rule is checked again on
// the server.
const ACCESS_ICON = { WORKSPACE: Globe2, LOCKED: LockKeyhole, PRIVATE: Lock } as const;

type Member = { id: string; name: string | null; username: string; avatarKey?: string | null };
const memberName = (member: Member) => member.name?.trim() || member.username;

// A member search for the owner and editor pickers: the workspace's
// members by name or username (letters, digits and underscores).
function MemberPicker({ workspaceId, label, action, exclude, onPick, disabled }: {
  workspaceId: string; label: string; action: string; exclude: string[]; onPick: (member: Member) => void; disabled?: boolean;
}) {
  const inputId = useId();
  const [text, setText] = useState("");
  const query = text.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 30);
  const members = useMentionMembers(workspaceId, query, Boolean(text.trim()));
  const results = (members.data ?? []).filter((member) => !exclude.includes(member.id));
  return <div>
    <label htmlFor={inputId} className="block text-[0.8125rem] font-medium text-text-primary">{label}</label>
    <input id={inputId} value={text} onChange={(event) => setText(event.target.value)} placeholder="Search by name or username" autoComplete="off" disabled={disabled} className={`${fieldClasses} mt-1.5`} />
    {text.trim() ? <ul aria-label={`${label}: results`} className="mt-1.5 max-h-48 overflow-y-auto rounded-[10px] border border-border-subtle">
      {results.map((member) => <li key={member.id} className="border-t border-border-subtle first:border-t-0">
        <button type="button" disabled={disabled} onClick={() => { onPick(member); setText(""); }}
          className="flex min-h-10 w-full items-center gap-2.5 px-3 text-left text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">
          <UserAvatar name={memberName(member)} className="size-6" />
          <span className="min-w-0 flex-1 truncate">{memberName(member)} <span className="text-text-muted">@{member.username}</span></span>
          <span className="shrink-0 text-xs font-medium text-brand-link">{action}</span>
        </button>
      </li>)}
      {members.data && !results.length ? <li className="px-3 py-2.5 text-xs text-text-muted">No members match “{text.trim()}”.</li> : null}
      {!members.data ? <li className="px-3 py-2.5 text-xs text-text-muted">Searching…</li> : null}
    </ul> : null}
  </div>;
}

export function ShareDialog({ page, workspaceName, onClose }: { page: PageMeta; workspaceName: string; onClose: () => void }) {
  const { user } = useAuth();
  const actions = usePageActions();
  const [status, setStatus] = useState<string | null>(null);
  const canManage = page.viewer.canManage && !page.archivedAt;
  const isCreator = Boolean(user?.id && page.createdBy.id === user.id);
  const isRow = Boolean(page.databaseId);
  const busy = actions.setAccess.isPending || actions.setEditors.isPending || actions.setOwner.isPending;
  const error = pageError(actions.setAccess.error ?? actions.setEditors.error ?? actions.setOwner.error, "Could not change access. Please try again.");
  const reset = () => { actions.setAccess.reset(); actions.setEditors.reset(); actions.setOwner.reset(); setStatus(null); };

  const changeAccess = (access: PageAccessLevel) => {
    if (access === page.access || busy) return;
    reset();
    actions.setAccess.mutate({ pageId: page.id, access }, { onSuccess: () => setStatus(`Access changed to ${ACCESS_LABELS[access]}.`) });
  };
  const setEditors = (userIds: string[], done: string) => {
    reset();
    actions.setEditors.mutate({ pageId: page.id, userIds }, { onSuccess: () => setStatus(done) });
  };
  const editorIds = page.editors.map((editor) => editor.id);

  return <Modal title="Share and access" description={<span className={overlayLabelClasses}>{page.title.trim() || "Untitled"}</span>} onClose={onClose} busy={busy}>
    <div className="space-y-6">
      {page.access === "PRIVATE" ? <div className="rounded-[12px] border border-callout-line bg-callout px-4 py-3.5">
        <p className="text-sm font-medium text-text-primary">{accessExplanation("PRIVATE", workspaceName)}</p>
        <p className="mt-1 text-xs leading-5 text-text-secondary">Publishing moves it and the pages inside it to the workspace’s Pages, where everyone in {workspaceName} can read and edit them.</p>
        {canManage ? <Button variant="primary" size="sm" className="mt-3" disabled={busy} onClick={() => changeAccess("WORKSPACE")}>Publish to workspace</Button> : null}
      </div> : null}

      {page.access !== "PRIVATE" && !isRow ? <fieldset disabled={!canManage || busy}>
        <legend className="text-sm font-medium text-text-primary">Who can see and edit</legend>
        <div className="mt-2 space-y-2">
          {ACCESS_ORDER.map((access) => {
            const Icon = ACCESS_ICON[access];
            const checked = page.access === access;
            const privateBlocked = access === "PRIVATE" && (!isCreator || page.isTemplate);
            return <label key={access} className={`flex min-h-11 items-start gap-3 rounded-[10px] border px-3 py-2.5 text-sm transition-colors duration-150 ${checked ? "border-brand-link bg-callout" : "border-border-subtle hover:bg-surface-hover"} ${privateBlocked ? "opacity-60" : "cursor-pointer"}`}>
              <input type="radio" name={`access-${page.id}`} value={access} checked={checked} disabled={privateBlocked} onChange={() => changeAccess(access)} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-medium text-text-primary"><Icon size={14} aria-hidden="true" />{ACCESS_LABELS[access]}</span>
                <span className="mt-0.5 block text-xs leading-5 text-text-muted">
                  {accessExplanation(access, workspaceName).replace(/^[^:]+: /, "")}
                  {access === "PRIVATE" && !isCreator ? " Only the page’s creator can make it private." : null}
                  {access === "PRIVATE" && page.isTemplate ? " Templates can’t be private." : null}
                </span>
              </span>
            </label>;
          })}
        </div>
        {!canManage ? <p className="mt-2 text-xs text-text-muted">Only the page’s owner or a workspace manager can change access.</p> : null}
      </fieldset> : null}
      {isRow ? <p className="text-sm text-text-secondary">This row follows its database’s access: {ACCESS_LABELS[page.access]}.</p> : null}

      {page.access !== "PRIVATE" && !isRow ? <section aria-labelledby={`owner-${page.id}`}>
        <h3 id={`owner-${page.id}`} className="text-sm font-medium text-text-primary">Owner</h3>
        <p className="mt-1 flex items-center gap-2 text-sm text-text-secondary">
          {page.owner ? <><UserAvatar name={page.owner.label} className="size-6" /><span>{page.owner.label}</span></> : <span className="font-medium text-attention-text">{BADGE_COPY.needsOwner}</span>}
        </p>
        {canManage ? <div className="mt-3">
          <MemberPicker workspaceId={page.workspaceId} label="Make someone else the owner" action="Make owner" exclude={page.owner ? [page.owner.id] : []} disabled={busy}
            onPick={(member) => { reset(); actions.setOwner.mutate({ pageId: page.id, ownerId: member.id }, { onSuccess: () => setStatus(`${memberName(member)} is now the owner.`) }); }} />
        </div> : null}
      </section> : null}

      {page.access === "LOCKED" && !isRow ? <section aria-labelledby={`editors-${page.id}`}>
        <h3 id={`editors-${page.id}`} className="text-sm font-medium text-text-primary">Page editors <span className="font-normal text-text-muted">{page.editors.length} of {PAGE_EDITORS_MAX}</span></h3>
        <p className="mt-0.5 text-xs text-text-muted">Besides the owner and workspace managers, these members can edit.</p>
        {page.editors.length ? <ul aria-label="Page editors" className="mt-2 divide-y divide-border-subtle rounded-[10px] border border-border-subtle">
          {page.editors.map((editor) => <li key={editor.id} className="flex min-h-10 items-center gap-2.5 px-3 text-sm text-text-primary">
            <UserAvatar name={editor.label} className="size-6" />
            <span className="min-w-0 flex-1 truncate">{editor.label}</span>
            {canManage ? <button type="button" disabled={busy} aria-label={`Remove ${editor.label} as a page editor`} onClick={() => setEditors(editorIds.filter((id) => id !== editor.id), `${editor.label} can no longer edit.`)}
              className="grid size-8 place-items-center rounded-lg text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"><X size={15} aria-hidden="true" /></button> : null}
          </li>)}
        </ul> : <p className="mt-2 text-xs text-text-muted">No page editors yet.</p>}
        {canManage && page.editors.length < PAGE_EDITORS_MAX ? <div className="mt-3">
          <MemberPicker workspaceId={page.workspaceId} label="Add a page editor" action="Add" exclude={editorIds} disabled={busy}
            onPick={(member) => setEditors([...editorIds, member.id], `${memberName(member)} can now edit.`)} />
        </div> : null}
      </section> : null}

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <p role="status" className="text-sm text-text-secondary empty:hidden">{status}</p>
      <div className="flex justify-end border-t border-border-subtle pt-4">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Done</Button>
      </div>
    </div>
  </Modal>;
}
