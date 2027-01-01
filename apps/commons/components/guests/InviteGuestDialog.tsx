"use client";

import { Check, Copy, X } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import type { GuestAccess, GuestGrantTarget, GuestInviteResult } from "@repo/validators/enterprise";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useGuestActions } from "@/hooks/useGuests";
import { GUEST_GRANTS_PER_INVITE_MAX, GUEST_INVITE_LIFETIME_DAYS } from "@/lib/enterprise/limits";

import { EndDateField } from "./EndDateField";
import { GuestItemPicker, KindIcon } from "./GuestItemPicker";
import { accessLabel, endOfDay, fieldClasses, grantInput, guestError } from "./guestUI";

type Chosen = GuestGrantTarget & { access: GuestAccess };

// Inviting a guest (H7 FRD, F4.1, FR-21): who, what they can open, until
// when, and a note. The link works once; it is emailed when this server can
// send email, and is always here to copy.
export function InviteGuestDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const { invite } = useGuestActions(workspaceId);
  const id = useId();
  const [who, setWho] = useState("");
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [endDay, setEndDay] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<{ field: "who" | "items"; text: string } | null>(null);
  const [sent, setSent] = useState<{ result: GuestInviteResult; to: string } | null>(null);
  const keyOf = (item: Pick<GuestGrantTarget, "kind" | "id">) => `${item.kind}:${item.id}`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (invite.isPending) return;
    const to = who.trim();
    if (!to) { setProblem({ field: "who", text: "Enter their email address or Commons username." }); return; }
    if (!chosen.length) { setProblem({ field: "items", text: "Choose at least one channel, page or decision." }); return; }
    setProblem(null);
    invite.mutate({
      workspaceId, emailOrUsername: to, grants: chosen.map((item) => grantInput(item.kind, item.id, item.access)),
      ...(endDay ? { expiresAt: endOfDay(endDay) } : {}), ...(note.trim() ? { note: note.trim() } : {}),
    }, { onSuccess: (result) => setSent({ result, to }) });
  };

  if (sent) return <InviteSent {...sent} onClose={onClose} />;

  const error = guestError(invite.error, "Could not send the invite. Please try again.");
  return <Modal title="Invite a guest" description="They see only what you choose here, and nothing else in the workspace." onClose={onClose} busy={invite.isPending}>
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <label htmlFor={`${id}-who`} className="block text-sm font-semibold text-text-primary">Email or username</label>
        <input id={`${id}-who`} value={who} maxLength={320} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={invite.isPending}
          aria-invalid={problem?.field === "who"} aria-describedby={problem?.field === "who" ? `${id}-who-error` : undefined}
          onChange={(event) => { setWho(event.target.value); setProblem(null); }} className={`${fieldClasses} mt-1.5`} />
        {problem?.field === "who" ? <p id={`${id}-who-error`} role="alert" className="mt-1.5 text-xs text-danger">{problem.text}</p> : null}
      </div>

      <div>
        {chosen.length ? <ul aria-label="They can open" className="mb-3 rounded-sm border border-border">
          {chosen.map((item) => <li key={keyOf(item)} className="flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border px-3 py-1.5 text-sm first:border-t-0">
            <KindIcon kind={item.kind} isPrivate={item.private} />
            <span className="min-w-0 flex-1 truncate text-text-primary">{item.title}</span>
            {item.kind === "PAGE"
              ? <select aria-label={`Access to ${item.title}`} value={item.access} disabled={invite.isPending}
                onChange={(event) => setChosen((current) => current.map((other) => (keyOf(other) === keyOf(item) ? { ...other, access: event.target.value as GuestAccess } : other)))}
                className={`${fieldClasses} !w-auto`}>
                <option value="READ">Read</option>
                <option value="COMMENT">Read and comment</option>
              </select>
              : <span className="text-xs text-text-muted">{accessLabel(item.kind, item.access)}</span>}
            <button type="button" aria-label={`Don't share ${item.title}`} disabled={invite.isPending} onClick={() => setChosen((current) => current.filter((other) => keyOf(other) !== keyOf(item)))}
              className="grid size-9 shrink-0 place-items-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-[3px] focus-visible:outline-focus-ring pointer-coarse:size-11"><X size={15} aria-hidden="true" /></button>
          </li>)}
        </ul> : null}
        {chosen.length < GUEST_GRANTS_PER_INVITE_MAX
          ? <GuestItemPicker workspaceId={workspaceId} taken={new Set(chosen.map(keyOf))} disabled={invite.isPending}
            onPick={(target) => { setProblem(null); setChosen((current) => [...current, { ...target, access: target.kind === "PAGE" ? "READ" : "PARTICIPATE" }]); }} />
          : <p className="text-xs text-text-muted">An invite can share up to {GUEST_GRANTS_PER_INVITE_MAX} things. You can add more after they join.</p>}
        {problem?.field === "items" ? <p role="alert" className="mt-1.5 text-xs text-danger">{problem.text}</p> : null}
      </div>

      <EndDateField value={endDay} onChange={setEndDay} disabled={invite.isPending} />

      <div>
        <label htmlFor={`${id}-note`} className="block text-sm font-semibold text-text-primary">Note <span className="font-normal text-text-muted">(optional)</span></label>
        <textarea id={`${id}-note`} value={note} rows={2} maxLength={500} disabled={invite.isPending} onChange={(event) => setNote(event.target.value)} className={`${fieldClasses} mt-1.5 resize-y`} />
      </div>

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={invite.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={invite.isPending}>{invite.isPending ? "Sending..." : "Send invite"}</Button>
      </div>
    </form>
  </Modal>;
}

function InviteSent({ result, to, onClose }: { result: GuestInviteResult; to: string; onClose: () => void }) {
  const id = useId();
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(result.url); setCopied("copied"); } catch { setCopied("failed"); }
  };
  return <Modal title={result.emailed ? "Invite sent" : "Invite ready"} onClose={onClose} initialFocus="[data-copy]"
    description={result.emailed ? `We emailed the link to ${to}. You can also copy it here.` : "Email isn't set up on this server. Copy the link and send it yourself."}>
    <label htmlFor={`${id}-link`} className="block text-sm font-semibold text-text-primary">Invite link</label>
    <div className="mt-1.5 flex flex-wrap gap-2">
      <input id={`${id}-link`} readOnly value={result.url} onFocus={(event) => event.target.select()} className={`${fieldClasses} flex-[1_1_14rem] !w-auto font-mono text-xs`} />
      <Button data-copy="" onClick={() => void copy()} icon={copied === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}>Copy link</Button>
    </div>
    <p role="status" className="mt-2 text-xs leading-5 text-text-muted">{copied === "copied" ? "Copied." : copied === "failed" ? "Could not copy. Select the link and copy it." : `It works once, for ${GUEST_INVITE_LIFETIME_DAYS} days. You won't see it again.`}</p>
    <div className="mt-5 flex justify-end border-t border-border pt-4"><Button variant="primary" onClick={onClose}>Done</Button></div>
  </Modal>;
}
