import type { Metadata } from "next";

import { AuthLayout } from "@/components/auth/AuthLayout";
import { AuthSwitchLink } from "@/components/auth/AuthSwitchLink";
import { ConnectExisting } from "@/components/auth/ProviderContinue";

export const metadata: Metadata = { title: "Connect your account | Commons", robots: { index: false } };

// The provider's email already has an account: prove it's yours before the
// provider is connected (Google and GitHub sign-in FRD, F3).
export default function ConnectExistingPage() {
  return (
    <AuthLayout
      variant="login"
      eyebrow="Welcome back"
      title="You already have an account."
      description="Sign in once more to connect it, then it’s one click next time."
      footer={<p>Not you? <AuthSwitchLink href="/login">Use a different account</AuthSwitchLink></p>}
    >
      <ConnectExisting />
    </AuthLayout>
  );
}
