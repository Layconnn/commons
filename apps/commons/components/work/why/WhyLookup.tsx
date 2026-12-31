"use client";

import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useState, type FormEvent } from "react";

import { whyLookupInputSchema } from "@repo/validators/why";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { isSha, parseGitHubUrl } from "@/lib/work/github-urls";
import { trpc } from "@/lib/trpc/api-client";

import { whyHref } from "./WhyCommandItem";
import { WhyResult } from "./WhyResult";

// "Why is this here?" (work FRD, F14.1 to F14.3; FR-57, FR-58): one field
// for a pull request, issue or commit link or a SHA, and the answer below,
// across every workspace the member belongs to. The link lives in the
// address (?q=, and ?repo= for a bare SHA), so it can be shared and Cmd-K can
// open it filled in. Live: why.lookup follows github.changed and every
// decision and task notice (lib/live/rules.ts), so the answer keeps up while
// it is open.

const fieldClass = "min-h-11 w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3.5 text-sm text-text-primary placeholder:text-text-muted hover:border-text-muted focus-visible:border-brand-link focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

const FIELD_LABEL = "Paste a pull request, issue or commit link, or a commit SHA";

// A bare SHA can name a repository so GitHub can be asked (FR-58).
const wantsRepo = (text: string) => isSha(text) && !parseGitHubUrl(text);

function validInput(text: string, repo: string) {
  const parsed = whyLookupInputSchema.safeParse({ text, repo: repo || undefined });
  if (!parsed.success) return { input: null, error: parsed.error.issues[0]?.message ?? FIELD_LABEL };
  if (!parseGitHubUrl(parsed.data.text) && !isSha(parsed.data.text)) return { input: null, error: `${FIELD_LABEL}.` };
  return { input: parsed.data, error: null };
}

type Asked = ReturnType<typeof validInput> | null;

// The field, remounted when the address changes (Cmd-K or a shared link
// while the page is open), so it always starts from the link asked about.
function LookupForm({ q, repoParam, asked, onAsk }: { q: string; repoParam: string; asked: Asked; onAsk: (href: string) => void }) {
  const [text, setText] = useState(q);
  const [repo, setRepo] = useState(repoParam);
  const [error, setError] = useState<string | null>(null);
  const fieldId = useId();
  const repoId = useId();
  const errorId = useId();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const checked = validInput(text, wantsRepo(text) ? repo.trim() : "");
    if (!checked.input) {
      setError(checked.error);
      return;
    }
    setError(null);
    onAsk(whyHref(checked.input.text, checked.input.repo));
  };

  const shownError = error ?? (asked && !asked.input ? asked.error : null);
  return <form role="search" aria-label="Why is this here?" onSubmit={submit} noValidate className="mt-6 max-w-[56rem] min-w-0">
    <label htmlFor={fieldId} className="mb-1.5 block text-sm font-medium text-text-primary">{FIELD_LABEL}</label>
    <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
      <input
        id={fieldId}
        type="text"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="https://github.com/acme/app/pull/118"
        aria-invalid={shownError ? true : undefined}
        aria-describedby={shownError ? errorId : undefined}
        className={`${fieldClass} sm:flex-1`}
      />
      <Button type="submit" variant="primary" icon={<Search size={15} aria-hidden="true" />} className="min-h-11 shrink-0">Look up</Button>
    </div>
    {wantsRepo(text) ? <div className="mt-3 max-w-md min-w-0">
      <label htmlFor={repoId} className="mb-1.5 block text-sm font-medium text-text-primary">Repository <span className="font-normal text-text-muted">(optional, owner/name)</span></label>
      <input id={repoId} type="text" autoComplete="off" spellCheck={false} value={repo} onChange={(event) => setRepo(event.target.value)} placeholder="acme/app" className={fieldClass} />
    </div> : null}
    {shownError ? <p id={errorId} role="alert" className="m-0 mt-2 text-sm text-danger">{shownError}</p> : null}
  </form>;
}

export function WhyLookup() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const q = params.get("q") ?? "";
  const repoParam = params.get("repo") ?? "";
  const asked: Asked = q ? validInput(q, wantsRepo(q) ? repoParam : "") : null;
  const lookup = trpc.why.lookup.useQuery(asked?.input ?? { text: "" }, { enabled: Boolean(asked?.input), retry: false, staleTime: 30_000 });

  const ask = (href: string) => {
    if (`${pathname}?${params.toString()}` === href) void lookup.refetch();
    else router.replace(href, { scroll: false });
  };

  return <div className="w-full min-w-0 max-w-none pb-12">
    <header className="canopy-rise border-b border-border-subtle pb-5">
      <p className="type-canopy-label m-0 text-xs tracking-[0.06em]">Just for you</p>
      <h1 className="type-canopy-title mt-2 text-[2.35rem] sm:text-[2.875rem]">Why is this here?</h1>
      <p className="mt-3 max-w-[64ch] text-[0.8125rem] leading-6 text-text-muted">From a pull request, issue or commit on GitHub back to the task and the decision behind it, in every workspace you belong to.</p>
    </header>

    <LookupForm key={`${q} ${repoParam}`} q={q} repoParam={repoParam} asked={asked} onAsk={ask} />

    <div className="mt-8 min-w-0" aria-live="polite" aria-busy={lookup.isFetching || undefined}>
      {!asked?.input ? null
        : lookup.isPending ? <LoadingState label="Looking it up…" />
          : lookup.error && !lookup.data ? <ErrorState title="Could not look this up" description={lookup.error.data?.code === "BAD_REQUEST" ? lookup.error.message : "Please try again in a moment."} onRetry={() => void lookup.refetch()} retrying={lookup.isFetching} />
            : lookup.data ? <WhyResult result={lookup.data} /> : null}
    </div>
  </div>;
}
