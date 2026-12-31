import type { Metadata } from "next";

import { WorkComingSoon } from "@/components/work/WorkComingSoon";

export const metadata: Metadata = { title: "My tasks · Commons" };

// My tasks (work FRD, F2.3, FR-8): open tasks assigned to me across
// workspaces, with my unconverted action items. Row 2 replaces this body.
export default function MyTasksRoute() {
  return <WorkComingSoon eyebrow="Just for you" title="My tasks" note="Your tasks are on their way" description="Tasks assigned to you in every workspace, grouped by when they're due, arrive here soon." />;
}
