import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CuratorPage } from "@/components/premises/curate/CuratorPage";
import { TwoStepNeeded } from "@/components/premises/curate/TwoStepNeeded";
import { curatorForPage } from "@/server/premises/page-access";

// The title would tell everyone else that there is a page here.
export async function generateMetadata(): Promise<Metadata> {
  return (await curatorForPage()) === "none" ? {} : { title: "Facts to publish | Commons" };
}

// The curator's screen (Public Premises FR-17 to FR-28).
export default async function CurateRoute() {
  const state = await curatorForPage();
  if (state === "none") notFound();
  return state === "needs_two_step" ? <TwoStepNeeded /> : <CuratorPage />;
}
