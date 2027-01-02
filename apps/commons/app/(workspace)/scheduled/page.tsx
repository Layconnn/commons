import type { Metadata } from "next";

import { ScheduledList } from "@/components/scheduling/ScheduledList";

export const metadata: Metadata = { title: "Scheduled · Commons" };

export default function Page() {
  return <ScheduledList />;
}
