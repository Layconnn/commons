"use client";

import { useId, useState } from "react";

import type { DataControlsView } from "@repo/validators/enterprise";

import { ConfirmDialog } from "@/components/integrations/webhooks/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { dataError, useDataActions } from "@/hooks/useDataControls";
import { AUDIT_RETENTION_DAYS, MESSAGE_RETENTION_DAYS, RETENTION_NOTICE_DAYS } from "@/lib/enterprise/limits";
import { isShorter, retentionLabel, type AuditRetentionDays, type MessageRetentionDays } from "@/lib/enterprise/retention";

const FOREVER = "forever";
const select = "min-h-10 w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary !outline-none pointer-coarse:min-h-11 disabled:opacity-60 sm:w-56";
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const runFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false });
const COULD_NOT_SAVE = "Could not save. Please try again.";

// How long messages and admin audit events are kept (H7 FRD, F11; FR-70,
// FR-73). Only the owner changes them; a shorter period asks first. A choice
// not saved yet stays when someone else's change arrives.
export function RetentionForm({ workspaceId, view }: { workspaceId: string; view: DataControlsView }) {
  const ids = { messages: useId(), messagesHelp: useId(), audit: useId(), auditHelp: useId() };
  const { setMessages, setAudit } = useDataActions(workspaceId);
  const [messages, setMessageChoice] = useState<string | null>(null);
  const [audit, setAuditChoice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"messages" | "audit" | null>(null);
  const [saved, setSaved] = useState("");

  const currentMessages = view.messageRetentionDays === null ? FOREVER : String(view.messageRetentionDays);
  const currentAudit = String(view.auditRetentionDays);
  const messageChoice = messages ?? currentMessages;
  const auditChoice = audit ?? currentAudit;
  const messageDays = messageChoice === FOREVER ? null : Number(messageChoice) as MessageRetentionDays;
  const auditDays = Number(auditChoice) as AuditRetentionDays;

  const saveMessages = () => setMessages.mutate({ workspaceId, days: messageDays }, { onSuccess: () => { setMessageChoice(null); setConfirming(null); setSaved("Message retention saved."); } });
  const saveAudit = () => setAudit.mutate({ workspaceId, days: auditDays }, { onSuccess: () => { setAuditChoice(null); setConfirming(null); setSaved("Audit event retention saved."); } });
  const submit = (kind: "messages" | "audit") => {
    setSaved("");
    setMessages.reset();
    setAudit.reset();
    const shorter = kind === "messages" ? isShorter(messageDays, view.messageRetentionDays) : isShorter(auditDays, view.auditRetentionDays);
    if (shorter) setConfirming(kind);
    else if (kind === "messages") saveMessages();
    else saveAudit();
  };
  const messageError = dataError(setMessages.error, COULD_NOT_SAVE);
  const auditError = dataError(setAudit.error, COULD_NOT_SAVE);

  return <section aria-labelledby="retention-title">
    <SectionLabel id="retention-title">Retention</SectionLabel>
    {view.canManage ? null : <p className="m-0 mt-1.5 text-sm leading-6 text-text-muted">Only the workspace owner can change these.</p>}
    <div className="mt-3 divide-y divide-border-subtle rounded-sm border border-border-subtle bg-surface">
      <div className="grid min-w-0 gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <div className="min-w-0">
          <h3 className="m-0 text-sm font-semibold text-text-primary">Message retention</h3>
          <p id={ids.messagesHelp} className="m-0 mt-1 max-w-[70ch] text-sm leading-6 text-text-secondary">
            Messages in channels, direct and group messages older than this are deleted once a day, with their files, reactions and polls. A message a decision came from is kept. Decisions, discussions, pages and tasks are never deleted.
          </p>
          {view.messageRetentionDays !== null && view.retentionRunAt ? <p className="m-0 mt-1.5 text-xs text-text-muted">Last run <time dateTime={new Date(view.retentionRunAt).toISOString()}>{runFormat.format(new Date(view.retentionRunAt))}</time>.</p> : null}
        </div>
        {view.canManage ? <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); submit("messages"); }}>
          <div className="min-w-0 flex-1 sm:flex-none">
            <label htmlFor={ids.messages} className="mb-1.5 block text-xs font-medium text-text-secondary">Keep messages</label>
            <select id={ids.messages} aria-describedby={ids.messagesHelp} className={select} value={messageChoice} disabled={setMessages.isPending} onChange={(event) => { setSaved(""); setMessageChoice(event.target.value); }}>
              <option value={FOREVER}>Forever</option>
              {[...MESSAGE_RETENTION_DAYS].reverse().map((days) => <option key={days} value={days}>{capital(retentionLabel(days))}</option>)}
            </select>
          </div>
          <Button type="submit" variant="primary" aria-label="Save message retention" disabled={messageChoice === currentMessages || setMessages.isPending}>{setMessages.isPending ? "Saving…" : "Save"}</Button>
        </form> : <p className="m-0 text-sm font-medium text-text-primary">{capital(retentionLabel(view.messageRetentionDays))}</p>}
        {messageError && confirming !== "messages" ? <p role="alert" className="m-0 text-sm text-danger lg:col-span-2">{messageError}</p> : null}
      </div>
      <div className="grid min-w-0 gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <div className="min-w-0">
          <h3 className="m-0 text-sm font-semibold text-text-primary">Admin audit events</h3>
          <p id={ids.auditHelp} className="m-0 mt-1 max-w-[70ch] text-sm leading-6 text-text-secondary">Changes to access, integrations, security and data in the audit log are deleted after this. What members did stays for as long as the workspace.</p>
        </div>
        {view.canManage ? <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); submit("audit"); }}>
          <div className="min-w-0 flex-1 sm:flex-none">
            <label htmlFor={ids.audit} className="mb-1.5 block text-xs font-medium text-text-secondary">Keep audit events</label>
            <select id={ids.audit} aria-describedby={ids.auditHelp} className={select} value={auditChoice} disabled={setAudit.isPending} onChange={(event) => { setSaved(""); setAuditChoice(event.target.value); }}>
              {AUDIT_RETENTION_DAYS.map((days) => <option key={days} value={days}>{capital(retentionLabel(days))}</option>)}
            </select>
          </div>
          <Button type="submit" variant="primary" aria-label="Save audit event retention" disabled={auditChoice === currentAudit || setAudit.isPending}>{setAudit.isPending ? "Saving…" : "Save"}</Button>
        </form> : <p className="m-0 text-sm font-medium text-text-primary">{capital(retentionLabel(view.auditRetentionDays))}</p>}
        {auditError && confirming !== "audit" ? <p role="alert" className="m-0 text-sm text-danger lg:col-span-2">{auditError}</p> : null}
      </div>
    </div>
    <p role="status" className={saved ? "m-0 mt-2 text-sm text-text-secondary" : "sr-only"}>{saved}</p>

    {confirming === "messages" ? <ConfirmDialog title={`Keep messages for ${retentionLabel(messageDays)}?`} confirm="Change retention" working="Saving…" danger busy={setMessages.isPending} error={messageError} onConfirm={saveMessages} onClose={() => setConfirming(null)}>
      <p className="m-0">Messages older than {retentionLabel(messageDays)} will be deleted for everyone, every day. If there are any now, the first are deleted {RETENTION_NOTICE_DAYS} days from now, and you can change this until then.</p>
      <p className="m-0 mt-2">Deleted messages can&rsquo;t be restored. Decisions, discussions, pages and tasks are never deleted by retention.</p>
    </ConfirmDialog> : null}
    {confirming === "audit" ? <ConfirmDialog title={`Keep audit events for ${retentionLabel(auditDays)}?`} confirm="Change retention" working="Saving…" danger busy={setAudit.isPending} error={auditError} onConfirm={saveAudit} onClose={() => setConfirming(null)}>
      <p className="m-0">Admin events older than {retentionLabel(auditDays)} are deleted within a day, and can&rsquo;t be restored. Export the audit log first if you need them.</p>
    </ConfirmDialog> : null}
  </section>;
}
