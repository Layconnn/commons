"use client";

import { useId } from "react";

import { trpc } from "@/lib/trpc/api-client";

// Settings > Notifications > Daily digest: "AI summary in my daily digest"
// (H6 FRD F2.1, F9, FR-4, FR-44). Mirrors the member's aiDigest; the save
// emits preferences.changed, so their other tabs follow live. While the
// settings load, DigestTimeSettings above shows the loading or error state.
export function DigestBriefToggle() {
  const id = useId();
  const utils = trpc.useUtils();
  const query = trpc.preferences.get.useQuery(undefined, { staleTime: 60_000 });
  const save = trpc.preferences.update.useMutation({ onSuccess: (data) => utils.preferences.get.setData(undefined, data) });
  if (!query.data) return null;
  // Show the change at once while it saves.
  const checked = save.isPending && typeof save.variables?.aiDigest === "boolean" ? save.variables.aiDigest : query.data.aiDigest;
  return <section aria-labelledby={`${id}-title`} className="mt-7">
    <h2 id={`${id}-title`} className="type-canopy-label m-0 mb-2.5">AI summary</h2>
    <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
      <label htmlFor={id} className="canopy-row flex cursor-pointer items-center gap-4 px-5 py-4 hover:bg-surface-subtle focus-within:bg-surface-subtle">
        <span className="min-w-0 flex-1">
          <span id={`${id}-label`} className="block text-[0.9375rem] font-medium text-text-primary">AI summary in my daily digest</span>
          <span id={`${id}-description`} className="mt-0.5 block text-[0.8125rem] text-text-muted">Starts the email with “In brief”: a few sentences on each workspace with AI on, with links to what they cite. Written only from what every member can read.</span>
        </span>
        <input id={id} type="checkbox" role="switch" checked={checked} onChange={(event) => save.mutate({ aiDigest: event.target.checked })} aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-6 w-10 shrink-0 rounded-full bg-control-border transition-colors peer-checked:bg-brand-action peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus-ring motion-reduce:transition-none after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-4" />
      </label>
    </div>
    {save.error ? <p role="alert" className="mt-2 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">Could not save. Try again.</p> : null}
  </section>;
}
