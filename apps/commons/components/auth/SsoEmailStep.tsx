"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { SSO_FAILURES } from "@/lib/enterprise/sso-messages";
import { safeNextPath } from "@/lib/safe-next";
import { trpc } from "@/lib/trpc/api-client";

const codeOf = (error: unknown) => (error as { data?: { code?: string } | null } | null)?.data?.code;

// The email decides which identity provider to open (H7 FR-59, F9.4).
export function SsoEmailStep({ intent, disabled = false, onCancel }: { intent: "login" | "register"; disabled?: boolean; onCancel: () => void }) {
  const id = useId();
  const utils = trpc.useUtils();
  const input = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => { input.current?.focus(); }, []);

  const go = async () => {
    if (busy || disabled) return;
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setProblem("Enter your work email.");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const { sso } = await utils.sso.lookup.fetch({ email: address }, { staleTime: 0 });
      if (sso) {
        // Stays busy: the browser is leaving for the identity provider.
        // A route that redirects there, not a page the router knows.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(`/api/auth/sso/start?${new URLSearchParams({ email: address, next: safeNextPath(window.location.search) })}`);
        return;
      }
      setProblem(SSO_FAILURES.unavailable);
    } catch (error) {
      const code = codeOf(error);
      setProblem(code === "TOO_MANY_REQUESTS" ? "Too many attempts. Please wait a moment and try again."
        : code === "BAD_REQUEST" ? "Enter your work email." : "We couldn't check that address. Please try again in a moment.");
    }
    setBusy(false);
    input.current?.focus();
  };
  // Enter continues here instead of submitting the form around it.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") { event.preventDefault(); void go(); }
    if (event.key === "Escape" && !busy) { event.preventDefault(); onCancel(); }
  };

  return (
    <div role="group" aria-labelledby={`${id}-title`} className="space-y-3 rounded-sm border border-border-subtle bg-surface-subtle p-4">
      <div>
        <p id={`${id}-title`} className="m-0 text-lg font-semibold text-text-primary">Single sign-on</p>
        <p id={`${id}-help`} className="m-0 mt-1 text-base text-text-secondary">{intent === "login" ? "Sign in" : "Join your workspace"} with your organization’s identity provider.</p>
      </div>
      <div className="space-y-2">
        <label htmlFor={id} className="block text-base font-semibold text-text-primary">Work address</label>
        <input ref={input} id={id} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={320} value={email} disabled={busy || disabled}
          onChange={(event) => { setEmail(event.target.value); setProblem(null); }} onKeyDown={onKeyDown}
          placeholder="you@company.com" aria-describedby={`${id}-help${problem ? ` ${id}-problem` : ""}`} aria-invalid={problem ? true : undefined}
          className={`h-[54px] w-full rounded-sm border bg-surface px-4 text-[1.0625rem] text-text-primary !outline-none transition-colors placeholder:text-text-muted hover:border-text-muted focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60 ${problem ? "border-danger" : "border-control-border"}`} />
        {problem ? <p id={`${id}-problem`} role="alert" className="m-0 text-[0.9375rem] leading-[1.45] text-danger">{problem}</p> : null}
      </div>
      {busy ? <span role="status" className="sr-only">Opening your identity provider…</span> : null}
      <div className="flex gap-2">
        <button type="button" disabled={busy || disabled} onClick={() => void go()}
          className="flex min-h-[54px] flex-1 items-center justify-center gap-2 rounded-sm bg-brand-action px-4 text-[1.0625rem] font-semibold text-on-brand-action transition-colors hover:bg-brand-action-hover active:bg-brand-action-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-65">
          {busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
          Go to your provider
        </button>
        <button type="button" disabled={busy} onClick={onCancel}
          className="min-h-[54px] rounded-sm px-4 text-[1.0625rem] font-semibold text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-65">Cancel</button>
      </div>
    </div>
  );
}
