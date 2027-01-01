import { SmoothScroll } from "@/components/common/SmoothScroll";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { premisesLive } from "@/server/premises/register";

// Every public page shares the eased scrolling, navbar, footer and theme control
// (landing pages PRD, FR-1; arch redesign FRD, FR-18 and FR-38).
export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SmoothScroll />
      <MarketingShell premises={await premisesLive()}>{children}</MarketingShell>
    </>
  );
}
