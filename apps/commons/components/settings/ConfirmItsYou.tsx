"use client";

import { useState, useSyncExternalStore } from "react";
import { Check, LoaderCircle, ShieldCheck } from "lucide-react";

import type { Provider } from "@repo/validators/auth";

import { GitHubMark, GoogleMark, PROVIDER_LABEL, providerErrorMessage } from "@/components/auth/ProviderButtons";
import { useAuth } from "@/hooks/useAuth";
import { trpc } from "@/lib/trpc/api-client";

// "Confirm it's you" for an account without a password (Google and GitHub
// sign-in FRD, F7 and FR-18): instead of a password field, sign in again with
// a connected provider and come back to this page. The action is then allowed
// for 10 minutes in this session; any two-step code it asks for still is.

// Whether the person types their password or confirms with a provider, and
// whether that confirmation is fresh. `ready` says the form may be sent.
export function useConfirmation(password: string) {
  const { user } = useAuth();
  const hasPassword = user?.hasPassword ?? true;
  const connections = trpc.security.connections.useQuery(undefined, { enabled: user?.hasPassword === false });
  const confirmed = connections.data?.confirmed ?? false;
  return { hasPassword, confirmed, ready: hasPassword ? Boolean(password) : confirmed, password: hasPassword ? password : undefined };
}

const noSubscription = () => () => undefined;
const errorFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  return providerErrorMessage(params.get("error"), params.get("provider"));
};

export function ConfirmItsYou({ action }: { action: string }) {
  const connections = trpc.security.connections.useQuery();
  const start = trpc.auth.providerStart.useMutation();
  const [chosen, setChosen] = useState<Provider | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const returned = useSyncExternalStore(noSubscription, errorFromUrl, () => null);
  const providers = connections.data?.connections.map((row) => row.provider) ?? [];

  const go = async (provider: Provider) => {
    setChosen(provider);
    setFailed(null);
    try {
      const { url } = await start.mutateAsync({ provider, intent: "reauth", next: window.location.pathname });
      window.location.assign(url);
    } catch {
      setFailed(`Couldn’t reach ${PROVIDER_LABEL[provider]}. Try again in a moment.`);
      setChosen(null);
    }
  };

  if (connections.data?.confirmed) {
    return <p role="status" className="m-0 flex items-center gap-2 rounded-[10px] border-l-2 border-success bg-callout px-3 py-2 text-sm text-text-primary"><Check size={15} aria-hidden="true" className="shrink-0 text-success" />You confirmed it’s you. You can {action} for the next 10 minutes.</p>;
  }
  return (
    <div className="rounded-[10px] border border-border-subtle bg-surface-subtle p-4">
      <p className="m-0 flex items-center gap-2 text-sm font-semibold text-text-primary"><ShieldCheck size={16} aria-hidden="true" />Confirm it’s you</p>
      <p className="m-0 mt-1 text-sm text-text-secondary">Your account has no password, so sign in again with an account you connected before you {action}.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {providers.map((provider) => (
          <button key={provider} type="button" disabled={chosen !== null} onClick={() => void go(provider)}
            className={`inline-flex min-h-10 items-center gap-2 rounded-[10px] border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 ${provider === "google" ? "provider-google" : "border-control-border bg-surface text-text-primary hover:bg-surface-hover"}`}>
            {chosen === provider ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : provider === "google" ? <GoogleMark size={16} /> : <GitHubMark size={16} />}
            Confirm with {PROVIDER_LABEL[provider]}
          </button>
        ))}
      </div>
      {failed ?? returned ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{failed ?? returned}</p> : null}
    </div>
  );
}
