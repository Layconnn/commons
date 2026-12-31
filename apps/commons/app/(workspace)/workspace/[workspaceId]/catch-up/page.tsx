import { IntelligenceComingSoon, IntelligenceShell } from "@/components/intelligence/IntelligenceShell";

// Catch me up (H6 FRD, F3, FR-17 to FR-24): what changed since your last
// visit, with what needs you first. Row 4 replaces this body.
export default function CatchUpRoute() {
  return <IntelligenceShell title="Catch me up" description="What changed since your last visit, with what needs you first.">
    <IntelligenceComingSoon title="Catch me up is on its way" description="What changed since your last visit arrives in this workspace soon." />
  </IntelligenceShell>;
}
