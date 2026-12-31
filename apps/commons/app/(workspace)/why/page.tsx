import type { Metadata } from "next";

import { WorkComingSoon } from "@/components/work/WorkComingSoon";

export const metadata: Metadata = { title: "Why is this here? · Commons" };

// "Why is this here?" (work FRD, F14, FR-57, FR-58): from a pull request,
// issue or commit to the decision it serves, across the member's
// workspaces. Row 8 replaces this body.
export default function WhyRoute() {
  return <WorkComingSoon eyebrow="Just for you" title="Why is this here?" note="The lookup is on its way" description="Paste a pull request, issue or commit link to find the decision behind it. This arrives soon." />;
}
