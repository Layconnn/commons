"use client";

import { useSyncExternalStore } from "react";

// The browser's install offer (FR-56, F14). Chromium fires beforeinstallprompt
// once per page load when Commons is installable; it is kept here so the
// account menu item and the banner share it. Installed, the offer goes away.

export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    notify();
  });
}

function subscribe(listener: () => void) {
  listen();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Listen as soon as this module loads in the browser, so the event (fired
// early in the page load) is not missed.
listen();

export function useInstallPrompt(): { canPrompt: boolean; installed: boolean; prompt: () => Promise<boolean> } {
  const canPrompt = useSyncExternalStore(subscribe, () => deferred !== null, () => false);
  const done = useSyncExternalStore(subscribe, () => installed, () => false);
  return {
    canPrompt,
    installed: done,
    prompt: async () => {
      const event = deferred;
      if (!event) return false;
      deferred = null;
      notify();
      await event.prompt();
      return (await event.userChoice).outcome === "accepted";
    },
  };
}

// Running as the installed app.
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches === true || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

// For tests.
export function setInstallPromptForTests(event: InstallPromptEvent | null) {
  deferred = event;
  installed = false;
  notify();
}
