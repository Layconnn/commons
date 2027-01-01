"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export const REFRESH_MS = 60_000;

// An open page follows the register (Public Premises NFR-2): visitors without an
// account have no live connection, so the page asks again every minute while
// somebody can see it, and when they come back to it. The answer comes from the
// cache, and what the person typed or selected stays.
export function KeepCurrent() {
  const router = useRouter();
  useEffect(() => {
    let asked = Date.now();
    const ask = () => {
      if (document.visibilityState !== "visible" || Date.now() - asked < REFRESH_MS) return;
      asked = Date.now();
      router.refresh();
    };
    const timer = window.setInterval(ask, REFRESH_MS);
    document.addEventListener("visibilitychange", ask);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", ask); };
  }, [router]);
  return null;
}
