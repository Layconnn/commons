"use client";

import { Download, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { useInstallPrompt } from "@/lib/pwa/install";
import { INSTALL_BANNER_AFTER_VISITS } from "@/lib/pwa/device";

const VISITS_KEY = "commons:visits";
const DISMISSED_KEY = "commons:install-banner";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows: the banner simply shows again next time.
  }
}

// A visit is a page load of the signed-in app, counted once per browser
// session. Returns whether the banner may show.
function countVisit(): boolean {
  if (typeof window === "undefined" || read(DISMISSED_KEY)) return false;
  let visits = Number(read(VISITS_KEY)) || 0;
  try {
    if (!sessionStorage.getItem(VISITS_KEY)) {
      sessionStorage.setItem(VISITS_KEY, "1");
      visits += 1;
      write(VISITS_KEY, String(visits));
    }
  } catch {
    // Without session storage, count nothing.
  }
  return visits >= INSTALL_BANNER_AFTER_VISITS;
}

// Once, after the third visit, a dismissible offer to install Commons (F14).
// Only where the browser can install it; it never comes back once dismissed
// or installed. The account menu's "Install Commons" stays available.
export function InstallBanner() {
  const { canPrompt, prompt } = useInstallPrompt();
  // Before hydration canPrompt is false, so the server and first render agree.
  const [eligible, setEligible] = useState(countVisit);

  if (!eligible || !canPrompt) return null;
  const close = () => {
    write(DISMISSED_KEY, "dismissed");
    setEligible(false);
  };

  return <aside aria-label="Install Commons" className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-md rounded-2xl border border-border-subtle bg-surface p-4 shadow-card sm:left-auto sm:right-6 sm:mx-0">
    <div className="flex items-start gap-3">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-callout text-brand-link"><Download size={17} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[0.9375rem] font-medium text-text-primary">Install Commons</p>
        <p className="mt-0.5 text-[0.8125rem] leading-snug text-text-muted">Open it from your dock or home screen, and get push for messages and mentions.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" onClick={() => void prompt().finally(close)}>Install</Button>
          <Button variant="ghost" size="sm" onClick={close}>Not now</Button>
        </div>
      </div>
      <button type="button" onClick={close} aria-label="Dismiss" className="grid size-8 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  </aside>;
}
