import type { Metadata } from "next";

import { MyTasks } from "@/components/work/tasks/MyTasks";

export const metadata: Metadata = { title: "My tasks · Commons" };

// My tasks (work FRD, F2.3, FR-8): open tasks assigned to me across
// workspaces, with my unconverted action items.
export default function MyTasksRoute() {
  return <MyTasks />;
}
