"use client";

import { useEffect } from "react";

import { InstallBanner } from "@/components/pwa/InstallBanner";
import { useLiveNotices } from "@/components/live/LiveProvider";
import { SW_URL, serviceWorkerSupported, setAppBadge } from "@/lib/pwa/browser";
import { trpc } from "@/lib/trpc/api-client";

// Kinds that can change the badge's count: reads and new notifications.
const BADGE_KINDS = new Set(["conversation.read", "notification.created", "notification.read"]);

// Registers the service worker (FR-57) and keeps the app badge (FR-62).
// Mounted once in the signed-in shell. Registration happens in production
// builds only, so development never serves a stale page; a new worker takes
// over on the next load.
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !serviceWorkerSupported()) return;
    const register = () => void navigator.serviceWorker.register(SW_URL, { scope: "/" }).catch(() => undefined);
    if (document.readyState === "complete") register();
    else {
      window.addEventListener("load", register, { once: true });
      return () => window.removeEventListener("load", register);
    }
  }, []);

  const utils = trpc.useUtils();
  const badge = trpc.push.badge.useQuery(undefined, { staleTime: 30_000, refetchOnWindowFocus: true, retry: false });
  const count = badge.data?.count;
  useEffect(() => {
    if (count !== undefined) setAppBadge(count);
  }, [count]);
  useLiveNotices((notice) => {
    if (BADGE_KINDS.has(notice.k) || notice.k.startsWith("notification.")) void utils.push.badge.invalidate();
  });

  return <InstallBanner />;
}
