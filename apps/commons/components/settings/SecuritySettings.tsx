"use client";

import { AlertTriangle, Download, KeyRound, Link2, Mail, LogIn, LogOut, Monitor, ShieldCheck, ShieldOff, Smartphone, Unlink, UserCheck, UserPen, UserPlus, UserX } from "lucide-react";
import { useState } from "react";

import { timeAgo } from "@/components/activity/RecentActivity";
import { ConnectedAccounts } from "@/components/settings/ConnectedAccounts";
import { useAuth } from "@/hooks/useAuth";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SettingsGroup, SettingsHeader, SettingsRow } from "@/components/settings/SettingsFrame";
import { ActionModal } from "@/components/common/ActionModal";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { trpc } from "@/lib/trpc/api-client";

// Sessions and the security log (settings PRD, FR-8 to FR-10).

const fullDate = (value: Date | string) =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));

export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  try { return new Intl.DisplayNames(undefined, { type: "region" }).of(code) ?? code; } catch { return code; }
}

const isPhone = (device: string) => /iPhone|Android|iPad/.test(device);
// How a session began (Google and GitHub sign-in FRD, FR-22).
const METHOD_LABEL: Record<string, string> = { GOOGLE: "With Google, ", GITHUB: "With GitHub, ", SSO: "With single sign-on, " };
const notice = "border-l-[3px] px-3 py-2 text-sm";

export function SecurityOverview() {
  const sessions = trpc.security.sessions.useQuery();
  const twoStep = trpc.security.twoStep.useQuery();
  const { user } = useAuth();
  const count = sessions.data?.length;
  return <div className="min-w-0">
    <SettingsHeader title="Security" intro="How you sign in, where you're signed in, and what happened to your account." />
    <SettingsGroup label="Sign-in">
      {user?.hasPassword === false
        ? <SettingsRow label="Password" description="Your account has no password. Add one to sign in with your email too." value="Not set" href="/settings/account/password" />
        : <SettingsRow label="Password" description="Changing it signs out your other devices." href="/settings/account/password" />}
      <SettingsRow label="Two-step sign-in" description="A code from an app on your phone after your password." value={twoStep.data ? (twoStep.data.enabled ? "On" : "Off") : "…"} href="/settings/security/two-step" />
    </SettingsGroup>
    <ConnectedAccounts />
    <SettingsGroup label="Activity">
      <SettingsRow label="Sessions" description="Where you're signed in. Sign out a lost or old device." value={count === undefined ? "…" : `${count} active`} href="/settings/security/sessions" />
      <SettingsRow label="Security log" description="Sign-ins, failed attempts and changes from the last 90 days." href="/settings/security/log" />
    </SettingsGroup>
  </div>;
}

export function SessionsSettings() {
  const utils = trpc.useUtils();
  const sessions = trpc.security.sessions.useQuery();
  const refresh = () => Promise.all([utils.security.sessions.invalidate(), utils.security.log.invalidate()]);
  const signOut = trpc.security.signOutSession.useMutation({ onSuccess: refresh, onError: refresh });
  const signOutOthers = trpc.security.signOutOthers.useMutation({ onSuccess: refresh });
  const [confirming, setConfirming] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const others = sessions.data?.filter((session) => !session.current) ?? [];
  // Follows the list, so a session that ends elsewhere closes its dialog.
  const current = others.find((session) => session.id === ending);
  const sessionName = (session: { device: string; country: string | null }) => { const place = countryName(session.country); return `${session.device}${place ? ` in ${place}` : ""}`; };

  return <div className="min-w-0">
    <SettingsHeader title="Sessions" intro="Every device signed in to your account. Signing one out ends it at once; signing in again starts a new session." back={{ href: "/settings/security", label: "Security" }} />
    {sessions.data ? <>
      <DataTable
        label="Signed-in sessions"
        rows={sessions.data}
        rowKey={(session) => session.id}
        rowName={sessionName}
        columns={[
          { key: "device", header: "Device", cell: (session) => <span className="flex min-w-0 items-center gap-2">
            <RowTitle icon={isPhone(session.device) ? <Smartphone size={17} aria-hidden="true" /> : <Monitor size={17} aria-hidden="true" />}>{session.device}</RowTitle>
            {session.current ? <StatusPill tone="decided" className="shrink-0 whitespace-nowrap">This device</StatusPill> : null}
          </span> },
          { key: "active", header: "Last active", width: "w-32", from: "sm", cell: (session) => session.current ? "Active now" : timeAgo(session.lastSeenAt) },
          { key: "place", header: "Place", width: "w-36", from: "lg", cell: (session) => countryName(session.country) ?? "Unknown" },
          { key: "since", header: "Signed in", width: "w-48", from: "lg", cell: (session) => fullDate(session.createdAt), detail: (session) => `${METHOD_LABEL[session.signInMethod ?? ""] ?? ""}${fullDate(session.createdAt)}` },
        ]}
        details="button"
        button={(session) => session.current ? null : { key: "sign-out", label: "Sign out", icon: LogOut, onSelect: () => { setDone(null); signOut.reset(); setEnding(session.id); } }}
      />
      {others.length ? <div className="mt-5"><Button variant="secondary" icon={<LogOut size={15} aria-hidden="true" />} onClick={() => { setDone(null); signOutOthers.reset(); setConfirming(true); }}>Sign out all other sessions</Button></div>
        : <p className="mt-5 text-sm text-text-muted">This is the only device signed in.</p>}
      {current ? <ActionModal title={`Sign out ${sessionName(current)}?`} description="It ends at once. Signing in there again starts a new session." confirmLabel="Sign out" busyLabel="Signing out…" danger
        busy={signOut.isPending} error={signOut.error ? signOut.error.data?.code === "NOT_FOUND" ? "That session had already ended." : "Could not sign that session out. Try again." : null} onClose={() => setEnding(null)}
        onConfirm={() => signOut.mutate({ sessionId: current.id }, { onSuccess: () => { setEnding(null); setDone(`${current.device} was signed out.`); } })} /> : null}
      {confirming && others.length ? <ActionModal title={`Sign out ${others.length === 1 ? "the other session" : `all ${others.length} other sessions`}?`} description="This device stays signed in." confirmLabel="Sign out" busyLabel="Signing out…" danger
        busy={signOutOthers.isPending} error={signOutOthers.error ? "Could not sign out your other sessions. Try again." : null} onClose={() => setConfirming(false)}
        onConfirm={() => signOutOthers.mutate(undefined, { onSuccess: (result) => { setConfirming(false); setDone(`${result.ended} ${result.ended === 1 ? "session was" : "sessions were"} signed out.`); } })} /> : null}
      {done ? <p role="status" className={`mt-4 ${notice} border-success bg-callout text-text-primary`}>{done}</p> : null}
    </> : <div className="mt-7">{sessions.error
      ? <ErrorState title="Could not load your sessions" description="Please try again in a moment." onRetry={() => void sessions.refetch()} retrying={sessions.isFetching} />
      : <LoadingState label="Loading your sessions…" />}</div>}
  </div>;
}

const EVENTS = {
  ACCOUNT_CREATED: { title: "Account created", Icon: UserPlus, warn: false },
  SIGNED_IN: { title: "Signed in", Icon: LogIn, warn: false },
  SIGN_IN_FAILED: { title: "Failed sign-in attempt", Icon: AlertTriangle, warn: true },
  SIGNED_OUT: { title: "Signed out", Icon: LogOut, warn: false },
  SESSION_SIGNED_OUT: { title: "Signed out another session", Icon: LogOut, warn: false },
  OTHER_SESSIONS_SIGNED_OUT: { title: "Signed out all other sessions", Icon: LogOut, warn: false },
  PASSWORD_CHANGED: { title: "Password changed", Icon: KeyRound, warn: false },
  USERNAME_CHANGED: { title: "Username changed", Icon: UserPen, warn: false },
  TWO_STEP_ENABLED: { title: "Two-step sign-in turned on", Icon: ShieldCheck, warn: false },
  TWO_STEP_DISABLED: { title: "Two-step sign-in turned off", Icon: ShieldOff, warn: true },
  RECOVERY_CODES_REGENERATED: { title: "New recovery codes made", Icon: KeyRound, warn: false },
  RECOVERY_CODE_USED: { title: "Signed in with a recovery code", Icon: KeyRound, warn: true },
  DATA_EXPORTED: { title: "Downloaded your data", Icon: Download, warn: false },
  ACCOUNT_CLOSED: { title: "Account closed", Icon: UserX, warn: true },
  ACCOUNT_RESTORED: { title: "Account reopened by signing in", Icon: UserCheck, warn: false },
  EMAIL_CHANGED: { title: "Email address changed", Icon: Mail, warn: false },
  // Google and GitHub sign-in FRD, FR-23.
  PROVIDER_CONNECTED: { title: "Connected", Icon: Link2, warn: false },
  PROVIDER_DISCONNECTED: { title: "Disconnected", Icon: Unlink, warn: true },
  // H7 FR-61.
  SSO_LINKED: { title: "Connected single sign-on", Icon: Link2, warn: false },
  PASSWORD_ADDED: { title: "Password added", Icon: KeyRound, warn: false },
} as const;

const PROVIDER_NAME: Record<string, string> = { GOOGLE: "Google", GITHUB: "GitHub", SSO: "single sign-on" };

// "Signed in with Google", "Connected GitHub", "Account created with Google".
export function eventTitle(kind: keyof typeof EVENTS, method: string | null | undefined): string {
  const title = EVENTS[kind].title;
  const provider = method ? PROVIDER_NAME[method] : undefined;
  if (!provider) return title;
  if (kind === "PROVIDER_CONNECTED" || kind === "PROVIDER_DISCONNECTED") return `${title} ${provider}`;
  if (kind === "SIGNED_IN" || kind === "ACCOUNT_CREATED") return `${title} with ${provider}`;
  return title;
}

function eventMeta(event: { kind: string; method?: string | null }) {
  const known = EVENTS[event.kind as keyof typeof EVENTS];
  return known ? { ...known, title: eventTitle(event.kind as keyof typeof EVENTS, event.method) } : { title: event.kind, Icon: LogIn, warn: false };
}

export function SecurityLogSettings() {
  const log = trpc.security.log.useInfiniteQuery({ take: 25 }, { getNextPageParam: (page) => page.nextCursor ?? undefined });
  const items = log.data?.pages.flatMap((page) => page.items) ?? [];
  return <div className="min-w-0">
    <SettingsHeader title="Security log" intro="What happened to your account in the last 90 days. A sign-in you don't recognise? Change your password and sign out your other sessions." back={{ href: "/settings/security", label: "Security" }} />
    {log.data ? items.length ? <>
      <DataTable
        label="Security events"
        rows={items}
        rowKey={(event) => event.id}
        rowName={(event) => eventMeta(event).title}
        columns={[
          { key: "event", header: "Event", cell: (event) => {
            const { title, Icon, warn } = eventMeta(event);
            return <RowTitle icon={<Icon size={15} aria-hidden="true" className={warn ? "text-attention-text" : ""} />}><span className={warn ? "text-attention-text" : ""}>{title}</span></RowTitle>;
          } },
          { key: "when", header: "When", width: "w-48", from: "sm", cell: (event) => <time dateTime={new Date(event.createdAt).toISOString()}>{fullDate(event.createdAt)}</time> },
          { key: "device", header: "Device", width: "w-44", from: "lg", cell: (event) => event.device ?? "Not recorded" },
          { key: "place", header: "Place", width: "w-36", from: "lg", cell: (event) => countryName(event.country) ?? "Not recorded" },
        ]}
        details="button"
      />
      {log.hasNextPage ? <div className="mt-4"><Button variant="secondary" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>{log.isFetchingNextPage ? "Loading..." : "Show older"}</Button></div> : null}
    </> : <div className="mt-7"><EmptyState title="Nothing yet" description="Sign-ins and changes to your account will appear here." /></div>
      : <div className="mt-7">{log.error
        ? <ErrorState title="Could not load the security log" description="Please try again in a moment." onRetry={() => void log.refetch()} retrying={log.isFetching} />
        : <LoadingState label="Loading the security log…" />}</div>}
  </div>;
}
