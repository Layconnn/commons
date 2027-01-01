"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import { ArrowRight, Check, KeyRound, LoaderCircle, X } from "lucide-react";

import { AuthField } from "@/components/auth/AuthField";
import { TwoStepCode } from "@/components/auth/LoginForm";
import { GitHubMark, GoogleMark, PROVIDER_LABEL, ProviderButtons } from "@/components/auth/ProviderButtons";
import { CONNECTED_KEY } from "@/components/auth/ProviderConnectedNotice";
import { useDebounced } from "@/hooks/useDebounced";
import { trpc } from "@/lib/trpc/api-client";
import { storeCsrfToken } from "@/lib/trpc/csrf";

// The steps after Google or GitHub that still need the person (Google and
// GitHub sign-in FRD): Choose your username (F1, FR-3 to FR-5), You already
// have an account (F3, FR-8, FR-9) and the two-step code (F2, FR-7). Each reads the pending step; once it has expired
// the person starts again from sign-in (F9.6).

const submitClass = "flex min-h-[54px] w-full items-center justify-center gap-2 rounded-sm bg-brand-action px-5 text-[1.0625rem] font-semibold text-on-brand-action transition-colors hover:bg-brand-action-hover active:bg-brand-action-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-65";
const alertClass = "rounded-sm border border-danger/30 bg-surface-subtle px-4 py-3 text-base text-danger outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";
const EXPIRED = "/login?error=expired";
const PAGE = { signup: "/register/continue", link: "/login/connect", "two-step": "/login/continue" } as const;

const codeOf = (error: unknown) => (error as { data?: { code?: string } | null } | null)?.data?.code;

// What is being connected: a provider, or a workspace's single sign-on (H7 FR-61).
type Connecting = "google" | "github" | "sso";

// The pending step, or a move to where the person should be instead.
function usePending(kind: keyof typeof PAGE) {
  const router = useRouter();
  const pending = trpc.auth.providerPending.useQuery(undefined, { retry: false, staleTime: Infinity, refetchOnWindowFocus: false });
  const other = pending.data && pending.data.kind !== kind ? PAGE[pending.data.kind] : null;
  const expired = pending.isError;
  useEffect(() => {
    if (expired) router.replace(EXPIRED);
    else if (other) router.replace(other);
  }, [expired, other, router]);
  return pending.data && !other ? pending.data : null;
}

// Signed in: hand the tab its CSRF token, as the sign-in form does.
function useSignedIn() {
  const utils = trpc.useUtils();
  const router = useRouter();
  return async (result: { csrfToken: string; next: string; connected?: string | null }) => {
    storeCsrfToken(result.csrfToken);
    try {
      if (result.connected) sessionStorage.setItem(CONNECTED_KEY, result.connected);
    } catch { /* no storage */ }
    await utils.notification.listForUser.reset();
    await utils.auth.me.invalidate();
    router.replace(result.next);
  };
}

function Waiting() {
  return <p role="status" className="flex items-center gap-2 text-base text-text-secondary"><LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Loading…</p>;
}

function ProviderBadge({ provider }: { provider: Connecting }) {
  if (provider === "sso") return <span className="inline-flex items-baseline gap-1.5 font-semibold text-text-primary [&>svg]:translate-y-0.5"><KeyRound size={15} aria-hidden="true" />single sign-on</span>;
  return <span className="inline-flex items-baseline gap-1.5 font-semibold text-text-primary [&>svg]:translate-y-0.5">{provider === "google" ? <GoogleMark size={15} /> : <GitHubMark size={15} />}{PROVIDER_LABEL[provider]}</span>;
}

export function ChooseUsername() {
  const pending = usePending("signup");
  if (!pending || pending.provider === "sso") return <Waiting />;
  return <ChooseUsernameForm provider={pending.provider} email={pending.email ?? ""} suggested={pending.suggestedUsername ?? ""} photoUrl={pending.photoUrl ?? null} />;
}

function ChooseUsernameForm({ provider, email, suggested, photoUrl }: { provider: "google" | "github"; email: string; suggested: string; photoUrl: string | null }) {
  const id = useId();
  const router = useRouter();
  const signedIn = useSignedIn();
  const [username, setUsername] = useState(suggested);
  const [usePhoto, setUsePhoto] = useState(true);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const complete = trpc.auth.completeProviderSignUp.useMutation();

  const typed = username.trim().toLowerCase();
  const debounced = useDebounced(typed, 350);
  const check = trpc.auth.providerUsernameAvailable.useQuery({ username: debounced }, { enabled: Boolean(debounced), staleTime: 10_000, retry: false });
  const settled = debounced === typed && !check.isFetching;
  const result = settled ? check.data : undefined;
  const status = !typed ? { tone: "bad" as const, text: "Choose a username." }
    : !result ? { tone: "checking" as const, text: "Checking…" }
      : result.available ? { tone: "ok" as const, text: `@${result.username} is available.` }
        : result.reason === "invalid" ? { tone: "bad" as const, text: result.message }
          : { tone: "bad" as const, text: "That username is taken." };
  const busy = complete.isPending || opening;
  const showPhoto = Boolean(photoUrl) && !photoFailed;

  useEffect(() => { if (problem) errorRef.current?.focus(); }, [problem]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !result?.available) return;
    setProblem(null);
    try {
      const done = await complete.mutateAsync({ username: result.username, usePhoto: Boolean(photoUrl) && usePhoto });
      setOpening(true);
      await signedIn(done);
    } catch (error) {
      const code = codeOf(error);
      if (code === "NOT_FOUND") { router.replace(EXPIRED); return; }
      setProblem(code === "CONFLICT" ? "That username was just taken. Try another."
        : code === "TOO_MANY_REQUESTS" ? "Too many attempts. Please wait a moment and try again."
          : "We couldn't create your account. Please try again in a moment.");
      void check.refetch();
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5" aria-label="Choose your username">
      <p className="text-pretty text-base text-text-secondary">You’re signing up with <ProviderBadge provider={provider} />. Choose the username teammates will mention you by.</p>
      <div className="space-y-2">
        <label htmlFor={`${id}-email`} className="block text-base font-semibold text-text-primary">Email</label>
        <input id={`${id}-email`} value={email} readOnly aria-describedby={`${id}-email-help`}
          className="h-[54px] w-full cursor-default rounded-sm border border-control-border bg-surface-subtle px-4 text-[1.0625rem] text-text-secondary !outline-none" />
        <p id={`${id}-email-help`} className="m-0 text-[0.9375rem] text-text-muted">From {PROVIDER_LABEL[provider]}, verified there.</p>
      </div>
      <div className="space-y-2">
        <label htmlFor={id} className="block text-base font-semibold text-text-primary">Username</label>
        <div className="flex h-[54px] items-center rounded-sm border border-control-border bg-surface pl-4 transition-colors focus-within:border-focus-ring focus-within:ring-2 focus-within:ring-focus-ring/25">
          <span aria-hidden="true" className="text-text-muted">@</span>
          <input id={id} value={username} onChange={(event) => { setUsername(event.target.value); setProblem(null); }} disabled={busy}
            autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={60} aria-invalid={status.tone === "bad" || undefined}
            aria-describedby={`${id}-status ${id}-help`}
            className="h-full min-w-0 flex-1 bg-transparent pl-0.5 pr-4 text-[1.0625rem] text-text-primary !outline-none disabled:opacity-60" />
        </div>
        <p id={`${id}-status`} aria-live="polite" className={`m-0 flex items-center gap-1.5 text-[0.9375rem] font-medium ${status.tone === "ok" ? "text-success" : status.tone === "bad" ? "text-danger" : "text-text-muted"}`}>
          {status.tone === "ok" ? <Check size={13} aria-hidden="true" /> : status.tone === "bad" ? <X size={13} aria-hidden="true" /> : <LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
          {status.text}
        </p>
        <p id={`${id}-help`} className="m-0 text-[0.9375rem] leading-[1.45] text-text-muted">3 to 30 letters, numbers and underscores. You can change it later in Settings.</p>
      </div>
      {showPhoto ? (
        <label className="flex cursor-pointer items-center gap-3 rounded-sm border border-border bg-surface-subtle px-4 py-3">
          {/* The provider's own photo host; no referrer goes with it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photoUrl!} alt="" width={40} height={40} referrerPolicy="no-referrer" onError={() => setPhotoFailed(true)} className="size-10 shrink-0 rounded-full object-cover" />
          <span className="min-w-0 flex-1 text-base">
            <span className="block font-semibold text-text-primary">Use this photo</span>
            <span className="block text-[0.9375rem] text-text-muted">Your {PROVIDER_LABEL[provider]} photo, as your profile photo. You can change it later.</span>
          </span>
          <input type="checkbox" checked={usePhoto} onChange={(event) => setUsePhoto(event.target.checked)} disabled={busy} className="size-4 shrink-0 accent-brand-action" />
        </label>
      ) : null}
      {problem ? <p ref={errorRef} tabIndex={-1} role="alert" className={alertClass}>{problem}</p> : null}
      {busy ? <span role="status" className="sr-only">{opening ? "Opening Commons..." : "Creating your account..."}</span> : null}
      <button type="submit" disabled={busy || !result?.available} className={submitClass}>
        {busy ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : null}
        {opening ? "Opening Commons..." : busy ? "Creating account..." : "Create account"}
        {!busy ? <ArrowRight size={17} aria-hidden="true" /> : null}
      </button>
    </form>
  );
}

// F3: prove the account is yours before the provider is connected.
export function ConnectExisting() {
  const pending = usePending("link");
  if (!pending) return <Waiting />;
  return <ConnectExistingForm provider={pending.provider} email={pending.email ?? ""} password={pending.linkWith?.password ?? false} others={pending.linkWith?.providers ?? []} workspaceName={pending.workspaceName} next={pending.next ?? "/start"} />;
}

function ConnectExistingForm({ provider, email, password, others, workspaceName, next }: { provider: Connecting; email: string; password: boolean; others: Array<"google" | "github">; workspaceName?: string; next: string }) {
  const router = useRouter();
  const signedIn = useSignedIn();
  const connect = trpc.auth.connectWithPassword.useMutation();
  const form = useForm<{ password: string }>({ defaultValues: { password: "" } });
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const busy = connect.isPending || opening;
  const sso = provider === "sso";
  const name = sso ? "single sign-on" : PROVIDER_LABEL[provider];

  useEffect(() => { if (problem) errorRef.current?.focus(); }, [problem]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const value = form.getValues("password");
    if (!value) { setProblem("Enter your password."); return; }
    setProblem(null);
    try {
      const result = await connect.mutateAsync({ password: value });
      if (result.twoStep) { router.replace("/login/continue"); return; }
      setOpening(true);
      await signedIn(result);
    } catch (error) {
      const code = codeOf(error);
      if (code === "NOT_FOUND") { router.replace(EXPIRED); return; }
      form.setValue("password", "");
      setProblem(code === "UNAUTHORIZED" ? "That password isn’t right."
        : code === "TOO_MANY_REQUESTS" ? "Too many attempts. Please wait a moment and try again."
          : code === "FORBIDDEN" && error instanceof Error ? error.message
          : code === "CONFLICT" ? sso ? "That identity is already connected to another Commons account." : `That ${name} account is already connected to another Commons account.`
            : "We couldn't connect it. Please try again in a moment.");
    }
  };

  return (
    <div className="space-y-5">
      {sso
        ? <p className="text-pretty text-base text-text-secondary">You already have a Commons account with <span className="font-semibold text-text-primary">{email}</span>. Sign in the usual way once to connect <ProviderBadge provider="sso" />{workspaceName ? ` for ${workspaceName}` : ""}.</p>
        : <p className="text-pretty text-base text-text-secondary"><span className="font-semibold text-text-primary">{email}</span> already has a Commons account. To keep it safe, Commons connects <ProviderBadge provider={provider} /> only once you show it’s yours.</p>}
      {password ? (
        <form onSubmit={submit} noValidate className="space-y-5" aria-label={`Sign in with your password to connect ${name}`}>
          <p className="text-lg font-semibold text-text-primary">Sign in with your password to connect {name}</p>
          <input type="email" value={email} autoComplete="username" readOnly hidden />
          <AuthField id="connect-password" label="Password" type="password" autoComplete="current-password" disabled={busy}
            registration={form.register("password", { onChange: () => setProblem(null) })} />
          {problem ? <p ref={errorRef} tabIndex={-1} role="alert" className={alertClass}>{problem}</p> : null}
          {busy ? <span role="status" className="sr-only">{opening ? "Opening Commons..." : "Checking..."}</span> : null}
          <button type="submit" disabled={busy} className={submitClass}>
            {busy ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : null}
            {opening ? "Opening Commons..." : busy ? "Checking..." : `Sign in and connect ${name}`}
            {!busy ? <ArrowRight size={17} aria-hidden="true" /> : null}
          </button>
        </form>
      ) : null}
      {others.length ? <ProviderButtons only={others} connecting={provider} next={next} divider={false} /> : null}
    </div>
  );
}

export function ProviderTwoStep() {
  const router = useRouter();
  const pending = usePending("two-step");
  const signedIn = useSignedIn();
  const verify = trpc.auth.providerTwoStep.useMutation();
  const next = useRef<{ csrfToken: string; next: string } | null>(null);
  if (!pending) return <Waiting />;
  return (
    <div className="space-y-4">
      <p className="text-pretty text-base text-text-secondary">{pending.provider === "sso" ? <>One more step before Commons connects <ProviderBadge provider="sso" />.</> : <>You signed in with <ProviderBadge provider={pending.provider} />. One more step.</>}</p>
      <TwoStepCode
        sendCode={async (code) => { next.current = await verify.mutateAsync({ code }); }}
        onSignedIn={() => { if (next.current) void signedIn(next.current); }}
        onRestart={(notice) => router.replace(notice ? EXPIRED : "/login")} />
    </div>
  );
}
