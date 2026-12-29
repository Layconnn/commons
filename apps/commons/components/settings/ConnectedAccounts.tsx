"use client";

import { useState, useSyncExternalStore } from "react";
import { LoaderCircle } from "lucide-react";
import Link from "next/link";

import type { Provider } from "@repo/validators/auth";

import { GitHubMark, GoogleMark, PROVIDER_LABEL, providerErrorMessage } from "@/components/auth/ProviderButtons";
import { Button } from "@/components/ui/Button";
import { trpc } from "@/lib/trpc/api-client";

// Connected accounts in Settings → Security (Google and GitHub sign-in FRD,
// F4, F5, FR-13 to FR-16): each provider, connected with its email and date,
// or not, with Connect or Disconnect. The last way in can't be removed
// (FR-15). Other open tabs update through the session.changed notice (FR-24).

const PROVIDERS: Provider[] = ["google", "github"];
export const LAST_WAY_IN = "Add a password or connect another account first.";
const notice = "rounded-[10px] border-l-2 px-3 py-2 text-sm";
const day = (value: Date | string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

const noSubscription = () => () => undefined;
// What the provider's return said: ?connected=google, or ?error=taken.
const returnFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  const connected = params.get("connected");
  if (connected === "google" || connected === "github") return `${PROVIDER_LABEL[connected]} is now connected. Next time you can continue with ${PROVIDER_LABEL[connected]}.`;
  return providerErrorMessage(params.get("error"), params.get("provider"));
};
const returnedOk = () => new URLSearchParams(window.location.search).has("connected");

export function ConnectedAccounts() {
  const utils = trpc.useUtils();
  const configured = trpc.auth.providers.useQuery(undefined, { staleTime: Infinity });
  const connections = trpc.security.connections.useQuery();
  const start = trpc.auth.providerStart.useMutation();
  const refresh = () => Promise.all([utils.security.connections.invalidate(), utils.security.log.invalidate(), utils.auth.me.invalidate()]);
  const disconnect = trpc.security.disconnectProvider.useMutation({ onSettled: refresh });
  const [confirming, setConfirming] = useState<Provider | null>(null);
  const [starting, setStarting] = useState<Provider | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const returned = useSyncExternalStore(noSubscription, returnFromUrl, () => null);
  const ok = useSyncExternalStore(noSubscription, returnedOk, () => false);

  const rows = connections.data?.connections ?? [];
  const available = configured.data ?? [];
  const shown = PROVIDERS.filter((provider) => available.includes(provider) || rows.some((row) => row.provider === provider));
  if (!connections.data || !shown.length) return null;
  const ways = rows.length + (connections.data.hasPassword ? 1 : 0);

  const connect = async (provider: Provider) => {
    setStarting(provider);
    setProblem(null);
    try {
      const { url } = await start.mutateAsync({ provider, intent: "connect" });
      window.location.assign(url);
    } catch {
      setProblem(`Couldn’t reach ${PROVIDER_LABEL[provider]}. Try again in a moment.`);
      setStarting(null);
    }
  };
  const remove = (provider: Provider) => {
    setProblem(null);
    disconnect.mutate({ provider }, {
      onSuccess: () => { setConfirming(null); setDone(`${PROVIDER_LABEL[provider]} was disconnected. Sessions already signed in stay signed in.`); },
      onError: (error) => setProblem(error.data?.code === "FORBIDDEN" ? LAST_WAY_IN : error.data?.code === "TOO_MANY_REQUESTS" ? "Too many attempts. Wait a minute and try again." : "Could not disconnect it. Try again."),
    });
  };

  return (
    <section aria-labelledby="group-connected-accounts" className="mt-7">
      <h2 id="group-connected-accounts" className="type-canopy-label m-0 mb-2.5">Connected accounts</h2>
      {returned && !done ? <p role={ok ? "status" : "alert"} className={`mb-3 ${notice} ${ok ? "border-success bg-callout text-text-primary" : "border-danger bg-surface-subtle text-danger"}`}>{returned}</p> : null}
      <ul className="m-0 list-none overflow-hidden rounded-2xl border border-border-subtle bg-surface p-0 shadow-card" aria-label="Connected accounts">
        {shown.map((provider) => {
          const row = rows.find((item) => item.provider === provider);
          const last = Boolean(row) && ways <= 1;
          const name = PROVIDER_LABEL[provider];
          return (
            <li key={provider} className="border-t border-border-subtle px-5 py-4 first:border-t-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface-subtle text-text-primary">{provider === "google" ? <GoogleMark size={17} /> : <GitHubMark size={17} />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem] font-medium text-text-primary">{name}</span>
                  <span className="mt-0.5 block truncate text-[0.8125rem] text-text-muted">{row ? `${row.email} · Connected ${day(row.connectedAt)}` : "Not connected"}</span>
                </span>
                {row
                  ? <Button variant="secondary" disabled={last || disconnect.isPending} aria-describedby={last ? `last-${provider}` : undefined} onClick={() => { setDone(null); setProblem(null); setConfirming(provider); }}>Disconnect</Button>
                  : available.includes(provider) ? <Button variant="secondary" disabled={starting !== null} onClick={() => void connect(provider)}>{starting === provider ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : null}Connect</Button> : null}
              </div>
              {last ? <p id={`last-${provider}`} className="m-0 mt-2 text-[0.8125rem] text-text-muted">{name} is the only way you sign in. {LAST_WAY_IN}</p> : null}
              {confirming === provider ? (
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-[10px] border border-border-subtle bg-surface-subtle px-3.5 py-3">
                  <p className="m-0 min-w-0 flex-1 text-sm text-text-primary">Disconnect {name}? You won’t be able to sign in with it until you connect it again.</p>
                  <Button variant="ghost" onClick={() => setConfirming(null)}>Cancel</Button>
                  <Button variant="danger" disabled={disconnect.isPending} onClick={() => remove(provider)}>{disconnect.isPending ? "Disconnecting..." : `Disconnect ${name}`}</Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {problem ? <p role="alert" className={`mt-3 ${notice} border-danger bg-surface-subtle text-danger`}>{problem}</p> : null}
      {done ? <p role="status" className={`mt-3 ${notice} border-success bg-callout text-text-primary`}>{done}</p> : null}
      {!connections.data.hasPassword ? <p className="m-0 mt-2.5 text-[0.8125rem] text-text-muted">Your account has no password. <Link href="/settings/account/password" className="font-medium text-brand-link underline underline-offset-2">Add a password</Link> to sign in with your email too.</p> : null}
    </section>
  );
}
