import type { Metadata } from "next";

import { FindingPage } from "@/components/premises/curate/FindingPage";
import { TwoStepNeeded } from "@/components/premises/curate/TwoStepNeeded";
import { curatorForPage } from "@/server/premises/page-access";

export async function generateMetadata(): Promise<Metadata> {
  return (await curatorForPage()) === "none" ? {} : { title: "Is this real? | Commons" };
}

// One finding, one screen (Public Premises FR-19). The layout has turned
// everyone else away.
export default async function FindingRoute({ params }: { params: Promise<{ findingId: string }> }) {
  const { findingId } = await params;
  return (await curatorForPage()) === "needs_two_step" ? <TwoStepNeeded /> : <FindingPage findingId={findingId} />;
}
