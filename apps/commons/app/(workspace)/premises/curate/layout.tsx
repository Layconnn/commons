import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { curatorForPage } from "@/server/premises/page-access";
import WorkspaceLayout from "../../workspace/layout";

// Everyone but a curator gets the 404 page, with its status. It is asked here,
// above the shell: the shell draws only a loading screen on the server, so an
// answer from the page itself would come after a 200.
// Premises belong to no workspace, so the pages use the shared signed-in shell.
export default async function CurateLayout({ children }: { children: ReactNode }) {
  if ((await curatorForPage()) === "none") notFound();
  return <WorkspaceLayout>{children}</WorkspaceLayout>;
}
