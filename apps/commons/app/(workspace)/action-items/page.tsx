import type { Metadata } from "next";

import { ActionItemsPage } from "@/components/pages/meeting/ActionItemsPage";

export const metadata: Metadata = { title: "My action items · Commons" };

export default function Page() {
  return <ActionItemsPage />;
}
