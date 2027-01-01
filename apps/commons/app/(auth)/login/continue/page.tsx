import type { Metadata } from "next";

import { AuthLayout } from "@/components/auth/AuthLayout";
import { AuthSwitchLink } from "@/components/auth/AuthSwitchLink";
import { ProviderTwoStep } from "@/components/auth/ProviderContinue";

export const metadata: Metadata = { title: "Confirm it’s you | Commons", robots: { index: false } };

// The two-step code after signing in with Google or GitHub (Google and GitHub
// sign-in FRD, F2).
export default function ProviderTwoStepPage() {
  return (
    <AuthLayout
      variant="login"
      eyebrow="Welcome back"
      title="Confirm it’s you."
      description="Your account has two-step sign-in on."
      footer={<p>Not you? <AuthSwitchLink href="/login">Use a different account</AuthSwitchLink></p>}
    >
      <ProviderTwoStep />
    </AuthLayout>
  );
}
