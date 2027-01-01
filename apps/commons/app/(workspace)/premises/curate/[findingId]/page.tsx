import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { FindingPage } from "@/components/premises/curate/FindingPage";
import { TwoStepNeeded } from "@/components/premises/curate/TwoStepNeeded";
import { curatorForPage } from "@/server/premises/page-access";

export async function generateMetadata(): Promise<Metadata> {
  return (await curatorForPage()) === "none" ? {} : { title: "Is this real? | Commons" };
}

// One finding, one screen (Public Premises FR-19).
export default async function FindingRoute({ params }: { params: Promise<{ findingId: string }> }) {
  const state = await curatorForPage();
  if (state === "none") notFound();
  const { findingId } = await params;
  return state === "needs_two_step" ? <TwoStepNeeded /> : <FindingPage findingId={findingId} />;
}
