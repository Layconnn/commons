"use client";

import { useState, useSyncExternalStore } from "react";
import { LoaderCircle } from "lucide-react";

import type { Provider } from "@repo/validators/auth";

import { trpc } from "@/lib/trpc/api-client";
import { AUTH_NOTICE_KEY, SSO_ERROR_PREFIX, SSO_FAILURES, isSsoFailure } from "@/lib/enterprise/sso-messages";
import { safeNextPath } from "@/lib/safe-next";

// "Continue with Google" and "Continue with GitHub" (Google and GitHub sign-in
// FRD, FR-1): only the providers set up here, no provider script (NFR-6).
// The brand marks follow each provider's guidelines (NFR-5).

export const PROVIDER_LABEL: Record<Provider, string> = { google: "Google", github: "GitHub" };

export function GoogleMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function GitHubMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor">
      <path d="M12 .3a12 12 0 0 0-3.8 23.38c.6.12.83-.26.83-.57L9 21.07c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.08-.74.09-.73.09-.73 1.2.09 1.83 1.24 1.83 1.24 1.07 1.83 2.81 1.3 3.49 1 .1-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.64 1.66.24 2.88.12 3.18a4.65 4.65 0 0 1 1.23 3.22c0 4.61-2.8 5.63-5.48 5.92.42.36.81 1.1.81 2.22l-.01 3.29c0 .31.2.69.82.57A12 12 0 0 0 12 .3" />
    </svg>
  );
}

const buttonClass = "flex min-h-[54px] w-full items-center justify-center gap-3 rounded-sm border px-5 py-2 text-[1.0625rem] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-65";
// Google's button: white with a grey outline, or near-black in dark mode
// (.provider-google in globals.css).
const STYLE: Record<Provider, string> = {
  google: "provider-google",
  github: "border-control-border bg-surface text-text-primary hover:bg-surface-hover",
};

// The F9 messages, from the callback's ?error= and ?provider= (FRD F9).
export function providerErrorMessage(code: string | null, provider: string | null): string | null {
  // A workspace's single sign-on (H7 FR-60): only the codes Commons knows.
  const failure = code?.startsWith(SSO_ERROR_PREFIX) ? code.slice(SSO_ERROR_PREFIX.length) : null;
  if (isSsoFailure(failure)) return SSO_FAILURES[failure];
  const name = provider === "google" || provider === "github" ? PROVIDER_LABEL[provider] : "the provider";
  switch (code) {
    case "cancelled": return `Sign-in with ${name} was cancelled. You can try again or use another way.`;
    case "provider": return `Sign-in with ${name} didn’t finish. You can try again or use another way.`;
    case "unverified_email": return `Your ${name} account has no verified email. Add one at ${name}, or sign up with email.`;
    case "expired": return "That sign-in link has expired. Please try again.";
    case "rate": return "Too many attempts. Please wait a moment and try again.";
    case "taken": return `That ${name} account is already connected to another Commons account.`;
    case "wrong_account": return `That ${name} account isn’t connected to this Commons account.`;
    default: return null;
  }
}

const noSubscription = () => () => undefined;
// The callback leaves a sentence that names the workspace in this tab's
// storage; the address alone can't put words on the page.
const noticeFor = (code: string | null): string | null => {
  try {
    const notice = JSON.parse(sessionStorage.getItem(AUTH_NOTICE_KEY) ?? "null") as { code?: unknown; message?: unknown } | null;
    return code && notice?.code === code && typeof notice.message === "string" ? notice.message : null;
  } catch { return null; }
};
const errorFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  const notice = noticeFor(params.get("error"));
  if (notice) return notice;
  return providerErrorMessage(params.get("error"), params.get("provider"));
};

export function ProviderError() {
  const message = useSyncExternalStore(noSubscription, errorFromUrl, () => null);
  if (!message) return null;
  return <p role="alert" className="rounded-sm border border-danger/30 bg-surface-subtle px-4 py-3 text-base text-danger">{message}</p>;
}

// next: where to land afterwards (FR-19); defaults to this page's ?next=.
// divider: the "or" line above the buttons, which sit under a form.
// only and connecting: "Continue with GitHub to connect Google" (FRD F3.5).
export function ProviderButtons({ next, divider = true, only, connecting }: { next?: string; divider?: boolean; only?: Provider[]; connecting?: Provider | "sso" }) {
  const providers = trpc.auth.providers.useQuery(undefined, { staleTime: Infinity, retry: false });
  const start = trpc.auth.providerStart.useMutation();
  const [chosen, setChosen] = useState<Provider | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const list = (providers.data ?? []).filter((provider) => !only || only.includes(provider));
  if (!list.length) return null;

  const go = async (provider: Provider) => {
    if (chosen) return;
    setChosen(provider);
    setFailed(null);
    try {
      const { url } = await start.mutateAsync({ provider, intent: "signin", next: next ?? safeNextPath(window.location.search) });
      window.location.assign(url);
    } catch (error) {
      const code = (error as { data?: { code?: string } | null }).data?.code;
      setFailed(code === "TOO_MANY_REQUESTS" ? "Too many attempts. Please wait a moment and try again." : `Couldn’t reach ${PROVIDER_LABEL[provider]}. Try again, or use another way.`);
      setChosen(null);
    }
  };

  return (
    <div className="space-y-3">
      {divider ? (
        <div className="flex items-center gap-4 pb-1.5 text-base text-text-muted" role="separator" aria-label="or">
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
          <span aria-hidden="true">or</span>
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
        </div>
      ) : null}
      {list.map((provider) => (
        <button key={provider} type="button" disabled={chosen !== null} aria-busy={chosen === provider || undefined} onClick={() => void go(provider)} className={`${buttonClass} ${STYLE[provider]}`}>
          {chosen === provider ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : provider === "google" ? <GoogleMark /> : <GitHubMark />}
          Continue with {PROVIDER_LABEL[provider]}{connecting ? ` to connect ${connecting === "sso" ? "single sign-on" : PROVIDER_LABEL[connecting]}` : ""}
        </button>
      ))}
      {chosen ? <span role="status" className="sr-only">Opening {PROVIDER_LABEL[chosen]}…</span> : null}
      {failed ? <p role="alert" className="text-base text-danger">{failed}</p> : null}
    </div>
  );
}
