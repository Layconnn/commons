import type { Metadata } from "next";

import { Logo } from "@/components/brand/Logo";
import { NoticePage, noticeText, noticeTitle } from "@/components/common/NoticePage";
import { TryAgainButton } from "@/components/pwa/TryAgainButton";

export const metadata: Metadata = { title: "Offline · Commons", robots: { index: false } };

// The offline page (real time FRD, FR-57). The service worker caches it at
// install and shows it for any page when the network is unreachable. Static:
// it holds nothing personal.
export const dynamic = "force-static";

export default function OfflinePage() {
  // The logo is not a link: there is nowhere to go without a network.
  return <NoticePage logo={<Logo width={36} />}>
    <h1 className={noticeTitle}>You&rsquo;re offline</h1>
    <p className={noticeText}>You&rsquo;re offline. Commons will reconnect when you&rsquo;re back.</p>
    <TryAgainButton />
  </NoticePage>;
}
