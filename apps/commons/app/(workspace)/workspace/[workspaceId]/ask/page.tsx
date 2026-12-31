import { IntelligenceComingSoon, IntelligenceShell } from "@/components/intelligence/IntelligenceShell";

// Ask the workspace (H6 FRD, F4, FR-25 to FR-31): ?q= fills the question and
// ?scope=decision:<id> (or page:, channel:) the scope. Row 3 replaces this body.
export default function AskRoute() {
  return <IntelligenceShell title="Ask" description="Cited answers from your decisions, discussions, channels and pages.">
    <IntelligenceComingSoon title="Ask is on its way" description="Answers that cite their sources arrive in this workspace soon." />
  </IntelligenceShell>;
}
