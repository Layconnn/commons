import type { Metadata } from "next";

import { AuthLayout } from "@/components/auth/AuthLayout";
import { AuthSwitchLink } from "@/components/auth/AuthSwitchLink";
import { ChooseUsername } from "@/components/auth/ProviderContinue";

export const metadata: Metadata = { title: "Choose your username | Commons", robots: { index: false } };

// After Google or GitHub, a new person chooses a username (Google and GitHub
// sign-in FRD, F1).
export default function ChooseUsernamePage() {
  return (
    <AuthLayout
      variant="register"
      eyebrow="Almost there"
      title="Choose your username."
      description="One last step and your Commons account is ready."
      footer={<p>Not you? <AuthSwitchLink href="/login">Use a different account</AuthSwitchLink></p>}
    >
      <ChooseUsername />
    </AuthLayout>
  );
}
