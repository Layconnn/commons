import type { Metadata } from "next";

import { CuratorPage } from "@/components/premises/curate/CuratorPage";
import { TwoStepNeeded } from "@/components/premises/curate/TwoStepNeeded";
import { curatorForPage } from "@/server/premises/page-access";

// The title would tell everyone else that there is a page here.
export async function generateMetadata(): Promise<Metadata> {
  return (await curatorForPage()) === "none" ? {} : { title: "Facts to publish | Commons" };
}

// The curator's screen (Public Premises FR-17 to FR-28). The layout has turned
// everyone else away.
export default async function CurateRoute() {
  return (await curatorForPage()) === "needs_two_step" ? <TwoStepNeeded /> : <CuratorPage />;
}
