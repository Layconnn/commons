"use client";

import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";

import { PROVIDER_LABEL } from "@/components/auth/ProviderButtons";

// "Google is now connected. Next time you can continue with Google." (Google
// and GitHub sign-in FRD, F3.4), once, on the first signed-in page after a
// provider was connected while signing in.
export const CONNECTED_KEY = "provider_connected";

export function ProviderConnectedNotice() {
  const [provider, setProvider] = useState<"google" | "github" | "sso" | null>(null);

  useEffect(() => {
    let value: string | null = null;
    try {
      value = sessionStorage.getItem(CONNECTED_KEY);
      sessionStorage.removeItem(CONNECTED_KEY);
    } catch { /* no storage */ }
    if (value !== "google" && value !== "github" && value !== "sso") return;
    // Read once after the page loads; storage isn't available while rendering.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProvider(value);
    const timer = setTimeout(() => setProvider(null), 10_000);
    return () => clearTimeout(timer);
  }, []);

  if (!provider) return null;
  const name = provider === "sso" ? "SSO" : PROVIDER_LABEL[provider];
  return (
    <div role="status" className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-50 mx-auto flex max-w-md items-start gap-3 rounded-lg border border-border-subtle bg-surface px-4 py-3 text-sm text-text-primary shadow-lg">
      <Check size={17} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />
      <p className="m-0 min-w-0 flex-1">{provider === "sso" ? "Single sign-on" : name} is now connected. Next time you can continue with {name}.</p>
      <button type="button" onClick={() => setProvider(null)} aria-label="Dismiss" className="-m-1 rounded-sm p-1 text-text-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
