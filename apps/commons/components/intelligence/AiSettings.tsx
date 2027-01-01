"use client";

import { useId, useState } from "react";

import { trpc } from "@/lib/trpc/api-client";

// Settings > Preferences > AI features (H6 FRD, F2, FR-4): "Show AI features"
// and "AI summary in my daily digest". Saved to the account, so they apply on
// every device; preferences.changed refreshes the member's other tabs and
// every AI entry point's state.

type Key = "aiFeatures" | "aiDigest";

const ROWS: { key: Key; label: string; description: string }[] = [
  { key: "aiFeatures", label: "Show AI features", description: "Catch me up's brief, Ask, Draft a decision and decision checks. Lists such as What changed and Similar decisions stay either way." },
  { key: "aiDigest", label: "AI summary in my daily digest", description: "\"In brief\" at the top of the email, for workspaces with AI on." },
];

export function AiSettings() {
  const titleId = useId();
  const baseId = useId();
  const preferences = trpc.preferences.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const utils = trpc.useUtils();
  // A choice shows at once and stays until the saved value comes back.
  const [chosen, setChosen] = useState<Partial<Record<Key, boolean>>>({});
  const save = trpc.preferences.update.useMutation({
    onSuccess: (data) => {
      utils.preferences.get.setData(undefined, data);
      void utils.intelligence.state.invalidate();
    },
    onSettled: () => setChosen({}),
  });
  const data = preferences.data ? { ...preferences.data, ...chosen } : undefined;

  return <section aria-labelledby={titleId} className="mt-7">
    <h2 id={titleId} className="type-canopy-label m-0 mb-2.5">AI features</h2>
    <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
      {ROWS.map((row) => {
        const id = `${baseId}-${row.key}`;
        return <label key={row.key} htmlFor={id} className="canopy-row flex cursor-pointer items-center gap-4 border-t border-border-subtle px-5 py-4 first:border-t-0 hover:bg-surface-subtle focus-within:bg-surface-subtle">
          <span className="min-w-0 flex-1">
            <span className="block text-[0.9375rem] font-medium text-text-primary">{row.label}</span>
            <span id={`${id}-hint`} className="mt-0.5 block text-[0.8125rem] leading-5 text-text-muted">{row.description}</span>
          </span>
          <input id={id} type="checkbox" role="switch" aria-describedby={`${id}-hint`} checked={data ? data[row.key] !== false : true} disabled={!data}
            onChange={(event) => {
              const value = event.target.checked;
              setChosen((current) => ({ ...current, [row.key]: value }));
              save.mutate(row.key === "aiFeatures" ? { aiFeatures: value } : { aiDigest: value });
            }}
            className="size-4 shrink-0 accent-[var(--color-brand-action)]" />
        </label>;
      })}
    </div>
    <p className="m-0 mt-2 text-xs leading-5 text-text-muted">Managers turn AI on for a workspace in its settings. These choices are yours alone.</p>
    {save.error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">Could not save. Try again.</p> : null}
  </section>;
}
