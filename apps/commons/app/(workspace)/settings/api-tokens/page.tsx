import type { Metadata } from "next";

import { ApiTokens } from "@/components/settings/ApiTokens";

export const metadata: Metadata = { title: "API tokens · Settings · Commons" };

export default function Page() {
  return <ApiTokens />;
}
