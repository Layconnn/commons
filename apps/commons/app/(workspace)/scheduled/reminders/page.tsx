import type { Metadata } from "next";

import { RemindersList } from "@/components/scheduling/RemindersList";

export const metadata: Metadata = { title: "Reminders · Commons" };

export default function Page() {
  return <RemindersList />;
}
