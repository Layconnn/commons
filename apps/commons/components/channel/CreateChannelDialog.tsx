"use client";

import { Hash, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";

import { CHANNEL_DESCRIPTION_MAX } from "@repo/validators/conversation";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useChannelActions } from "@/hooks/useChannels";

import { channelError, channelNameProblem, fieldClasses, previewChannelName } from "./channelUI";

type Visibility = "PUBLIC" | "PRIVATE";

const VISIBILITY: Array<{ value: Visibility; label: string; hint: string }> = [
  { value: "PUBLIC", label: "Public", hint: "Anyone in the workspace can find and join it." },
  { value: "PRIVATE", label: "Private", hint: "Only people you add can see it." },
];

// Create a channel (real time FRD, F1, FR-1, FR-2). Typed names are lower-cased
// with spaces as hyphens, previewed as "#name". On Create the channel opens;
// a private one opens with Add people next.
export function CreateChannelDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const router = useRouter();
  const { create } = useChannelActions(workspaceId);
  const ids = { name: useId(), nameHint: useId(), description: useId(), problem: useId(), visibility: useId() };
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("PUBLIC");
  const [problem, setProblem] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const preview = previewChannelName(name);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    const found = channelNameProblem(name);
    if (found) { setProblem(found); nameRef.current?.focus(); return; }
    setProblem(null);
    create.mutate({ workspaceId, name: preview, description: description.trim() || undefined, visibility }, {
      onSuccess: (created) => {
        onClose();
        router.push(`/workspace/${workspaceId}/c/${created.conversationId}${visibility === "PRIVATE" ? "?add=1" : ""}`);
      },
    });
  };

  const error = problem ?? channelError(create.error, "Could not create the channel. Please try again.");
  return <Modal title="Create a channel" description="Channels are where your team talks about one topic." onClose={onClose} busy={create.isPending}>
    <form onSubmit={submit} noValidate aria-label="Create a channel" className="space-y-5">
      <div>
        <label htmlFor={ids.name} className="block text-sm font-medium text-text-primary">Name</label>
        <div className="mt-1.5 flex min-w-0 items-center rounded-[10px] border border-control-border bg-surface focus-within:border-focus-ring focus-within:ring-2 focus-within:ring-focus-ring/25">
          <Hash aria-hidden="true" className="ml-3 size-4 shrink-0 text-text-muted" />
          <input id={ids.name} ref={nameRef} value={name} maxLength={100} autoComplete="off" spellCheck={false} placeholder="design-reviews"
            onChange={(event) => { setName(event.target.value); setProblem(null); create.reset(); }}
            aria-invalid={Boolean(problem)} aria-describedby={[ids.nameHint, error ? ids.problem : null].filter(Boolean).join(" ")}
            className="min-h-10 w-full min-w-0 bg-transparent px-2 text-sm text-text-primary placeholder:text-text-muted !outline-none" />
        </div>
        <p id={ids.nameHint} className="m-0 mt-1.5 text-xs text-text-muted">
          {preview && preview !== name.trim() ? <>Will be <span className="font-mono text-text-secondary">#{preview}</span>. </> : null}
          Lowercase letters, numbers, hyphens and underscores.
        </p>
      </div>
      <div>
        <label htmlFor={ids.description} className="block text-sm font-medium text-text-primary">Description <span className="font-normal text-text-muted">(optional)</span></label>
        <textarea id={ids.description} value={description} maxLength={CHANNEL_DESCRIPTION_MAX} rows={3} onChange={(event) => setDescription(event.target.value)}
          placeholder="What is this channel about?" className={`${fieldClasses} mt-1.5 resize-y`} />
      </div>
      <fieldset>
        <legend id={ids.visibility} className="text-sm font-medium text-text-primary">Visibility</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {VISIBILITY.map((option) => {
            const checked = visibility === option.value;
            return <label key={option.value} className={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-[10px] border px-3 py-2.5 text-sm transition-colors duration-150 ${checked ? "border-brand-link bg-callout" : "border-border-subtle hover:bg-surface-hover"}`}>
              <input type="radio" name={ids.visibility} value={option.value} checked={checked} onChange={() => setVisibility(option.value)} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-medium text-text-primary">
                  {option.value === "PRIVATE" ? <Lock aria-hidden="true" className="size-3.5" /> : <Hash aria-hidden="true" className="size-3.5" />}
                  {option.label}
                </span>
                <span className="mt-0.5 block text-xs leading-5 text-text-muted">{option.hint}</span>
              </span>
            </label>;
          })}
        </div>
      </fieldset>
      {error ? <p id={ids.problem} role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={create.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>{create.isPending ? "Creating..." : "Create"}</Button>
      </div>
    </form>
  </Modal>;
}
