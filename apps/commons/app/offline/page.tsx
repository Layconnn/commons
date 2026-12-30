import type { Metadata } from "next";

import { TryAgainButton } from "@/components/pwa/TryAgainButton";

export const metadata: Metadata = { title: "Offline · Commons", robots: { index: false } };

// The offline page (real time FRD, FR-57). The service worker caches it at
// install and shows it for any page when the network is unreachable. Static:
// it holds nothing personal.
export const dynamic = "force-static";

export default function OfflinePage() {
  return <main className="grid min-h-screen place-items-center bg-canvas px-4 py-12 text-text-primary">
    <section aria-labelledby="offline-title" className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface p-8 text-center shadow-card">
      <span aria-hidden="true" className="mx-auto grid size-12 place-items-center rounded-xl bg-sidebar text-lg font-bold text-sidebar-live">C</span>
      <h1 id="offline-title" className="mt-5 font-serif text-[1.875rem] leading-tight">You&rsquo;re offline</h1>
      <p className="mt-2 text-sm leading-6 text-text-secondary">You&rsquo;re offline. Commons will reconnect when you&rsquo;re back.</p>
      <TryAgainButton />
    </section>
  </main>;
}
