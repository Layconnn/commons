import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { WhyLookup } from "@/components/work/why/WhyLookup";

export const metadata: Metadata = { title: "Why is this here? · Commons" };

// "Why is this here?" (work FRD, F14, FR-57, FR-58): from a pull request,
// issue or commit to the decision it serves, across the member's
// workspaces. The link asked about lives in the address (?q=).
export default function WhyRoute() {
  return <Suspense fallback={<LoadingState label="Loading…" />}>
    <WhyLookup />
  </Suspense>;
}
