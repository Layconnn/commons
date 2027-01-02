import type { Metadata } from "next";

import { PushSettings } from "@/components/pwa/PushSettings";

export const metadata: Metadata = { title: "Devices and push · Settings · Commons" };

export default function Page() {
  return <PushSettings />;
}
