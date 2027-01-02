"use client";

import { useState, useSyncExternalStore } from "react";
import { Link2, Unlink } from "lucide-react";
import Link from "next/link";

import type { Provider } from "@repo/validators/auth";

import { GitHubMark, GoogleMark, PROVIDER_LABEL, providerErrorMessage } from "@/components/auth/ProviderButtons";
import { ActionModal } from "@/components/common/ActionModal";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { trpc } from "@/lib/trpc/api-client";

// Connected accounts in Settings → Security (Google and GitHub sign-in FRD,
// F4, F5, FR-13 to FR-16): each provider, connected with its email and date,
// or not, with Connect or Disconnect. The last way in can't be removed
// (FR-15). Other open tabs update through the session.changed notice (FR-24).

const PROVIDERS: Provider[] = ["google", "github"];
export const LAST_WAY_IN = "Add a password or connect another account first.";
const notice = "border-l-[3px] px-3 py-2 text-sm";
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
  const [refused, setRefused] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const returned = useSyncExternalStore(noSubscription, returnFromUrl, () => null);
  const ok = useSyncExternalStore(noSubscription, returnedOk, () => false);

  const rows = connections.data?.connections ?? [];
  const available = configured.data ?? [];
  const shown = PROVIDERS.filter((provider) => available.includes(provider) || rows.some((row) => row.provider === provider));
  if (!connections.data || !shown.length) return null;
  const connectionOf = (provider: Provider) => rows.find((row) => row.provider === provider);
  // Closes by itself when it is disconnected in another tab.
  const leaving = confirming && connectionOf(confirming) ? confirming : null;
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
    setRefused(null);
    disconnect.mutate({ provider }, {
      onSuccess: () => { setConfirming(null); setDone(`${PROVIDER_LABEL[provider]} was disconnected. Sessions already signed in stay signed in.`); },
      onError: (error) => setRefused(error.data?.code === "FORBIDDEN" ? LAST_WAY_IN : error.data?.code === "TOO_MANY_REQUESTS" ? "Too many attempts. Wait a minute and try again." : "Could not disconnect it. Try again."),
    });
  };

  return (
    <section aria-labelledby="group-connected-accounts" className="mt-9">
      <h2 id="group-connected-accounts" className="type-card-title m-0 mb-2.5">Connected accounts</h2>
      {returned && !done ? <p role={ok ? "status" : "alert"} className={`mb-3 ${notice} ${ok ? "border-success bg-callout text-text-primary" : "border-danger bg-surface-subtle text-danger"}`}>{returned}</p> : null}
      <DataTable
        label="Connected accounts"
        rows={shown}
        rowKey={(provider) => provider}
        rowName={(provider) => PROVIDER_LABEL[provider]}
        columns={[
          { key: "account", header: "Account", cell: (provider) => <RowTitle icon={<span className="text-text-primary">{provider === "google" ? <GoogleMark size={17} /> : <GitHubMark size={17} />}</span>}>{PROVIDER_LABEL[provider]}</RowTitle> },
          { key: "state", header: "Status", width: "w-32", cell: (provider) => connectionOf(provider) ? "Connected" : "Not connected" },
          { key: "email", header: "Email", width: "w-52", from: "md", cell: (provider) => connectionOf(provider)?.email ?? "—" },
          { key: "since", header: "Since", width: "w-32", from: "lg", cell: (provider) => { const row = connectionOf(provider); return row ? day(row.connectedAt) : "—"; } },
        ]}
        button={(provider) => connectionOf(provider)
          ? { key: "disconnect", label: "Disconnect", icon: Unlink, disabled: ways <= 1, onSelect: () => { setDone(null); setRefused(null); setConfirming(provider); } }
          : available.includes(provider) ? { key: "connect", label: "Connect", icon: Link2, disabled: starting !== null, onSelect: () => void connect(provider) } : null}
      />
      {rows.length && ways <= 1 ? <p className="m-0 mt-2.5 text-xs text-text-muted">{PROVIDER_LABEL[rows[0]!.provider as Provider]} is the only way you sign in. {LAST_WAY_IN}</p> : null}
      {leaving ? <ActionModal title={`Disconnect ${PROVIDER_LABEL[leaving]}?`} description="You won’t be able to sign in with it until you connect it again." confirmLabel={`Disconnect ${PROVIDER_LABEL[leaving]}`} busyLabel="Disconnecting…" danger
        busy={disconnect.isPending} error={refused} onClose={() => setConfirming(null)} onConfirm={() => remove(leaving)} /> : null}
      {problem ? <p role="alert" className={`mt-3 ${notice} border-danger bg-surface-subtle text-danger`}>{problem}</p> : null}
      {done ? <p role="status" className={`mt-3 ${notice} border-success bg-callout text-text-primary`}>{done}</p> : null}
      {!connections.data.hasPassword ? <p className="m-0 mt-2.5 text-xs text-text-muted">Your account has no password. <Link href="/settings/account/password" className="font-medium text-brand-link underline underline-offset-2">Add a password</Link> to sign in with your email too.</p> : null}
    </section>
  );
}
