"use client";

import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { DecisionGraphPage } from "@/components/decision-graph/DecisionGraphPage";

// Decisions → Graph (signature depth FRD, F10, FR-31, FR-32). useSearchParams
// (the filters) needs a Suspense boundary.
export default function DecisionGraphRoute() {
  return (
    <Suspense fallback={<div className="py-8"><LoadingState label="Loading the graph..." /></div>}>
      <DecisionGraphPage />
    </Suspense>
  );
}
