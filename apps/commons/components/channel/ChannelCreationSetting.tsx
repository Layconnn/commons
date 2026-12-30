"use client";

import { useId, useState } from "react";

import type { ChannelCreationPolicy } from "@repo/validators/conversation";
import { useChannelActions, useChannelCreationPolicy } from "@/hooks/useChannels";

import { channelError } from "./channelUI";

// Workspace settings: "Who can create channels" (real time FRD, FR-9).
// Members (the default) or Managers. Only managers change it; everyone sees
// it. The change reaches every member's "Add channel" menu live
// (workspace.updated refreshes channel.creationPolicy).
export type ChannelCreationSettingProps = {
  workspaceId: string;
  canManage: boolean;
};

const OPTIONS: Array<{ value: ChannelCreationPolicy; label: string; hint: string }> = [
  { value: "MEMBERS", label: "Every member", hint: "Anyone in the workspace can create public and private channels." },
  { value: "MANAGERS", label: "Only managers", hint: "Only the owner and admins can create channels." },
];

export function ChannelCreationSetting({ workspaceId, canManage }: ChannelCreationSettingProps) {
  const policy = useChannelCreationPolicy(workspaceId);
  const { setCreationPolicy } = useChannelActions(workspaceId);
  const name = useId();
  // The choice shows at once; it settles to the saved value (or back, on an error).
  const [choosing, setChoosing] = useState<ChannelCreationPolicy | null>(null);
  if (!policy.data) return null;
  const current = choosing ?? policy.data.policy;
  const editable = canManage && policy.data.canChange;
  const error = channelError(setCreationPolicy.error, "Could not save. Please try again.");
  // The same section shape as the rest of workspace settings.
  return <section aria-labelledby="channel-creation-title" className="mt-8">
    <h2 id="channel-creation-title" className="type-canopy-label m-0">Channels</h2>
    <p className="m-0 mt-1.5 max-w-[60ch] text-[0.8125rem] leading-6 text-text-muted">Who can create channels in this workspace.</p>
    <fieldset className="mt-3 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
      <legend className="sr-only">Who can create channels</legend>
      <div className="space-y-2">
        {OPTIONS.map((option) => {
          const checked = current === option.value;
          return <label key={option.value} className={`flex min-h-11 items-start gap-3 rounded-[10px] border px-3 py-2.5 ${checked ? "border-brand-link bg-callout" : "border-border-subtle"} ${editable ? "cursor-pointer hover:bg-surface-hover" : ""}`}>
            <input type="radio" name={name} value={option.value} checked={checked} disabled={!editable || setCreationPolicy.isPending}
              onChange={() => { setChoosing(option.value); setCreationPolicy.mutate({ workspaceId, policy: option.value }, { onSettled: () => setChoosing(null) }); }} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
            <span className="min-w-0 text-sm">
              <span className="block font-medium text-text-primary">{option.label}</span>
              <span className="block text-xs leading-5 text-text-muted">{option.hint}</span>
            </span>
          </label>;
        })}
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      {setCreationPolicy.isSuccess && !error ? <p role="status" className="mt-3 text-[0.8125rem] text-text-secondary">Saved. Everyone&rsquo;s Add channel menu follows it.</p> : null}
      {!editable ? <p className="m-0 mt-3 border-t border-border-subtle pt-3 text-[0.8125rem] text-text-muted">Only admins and the owner can change this.</p> : null}
    </fieldset>
  </section>;
}
