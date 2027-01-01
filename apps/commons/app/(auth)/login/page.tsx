import type { Metadata } from "next";

import { LoginForm } from "@/components/auth/LoginForm";
import { AuthSwitchLink } from "@/components/auth/AuthSwitchLink";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { SignedOutNotice } from "@/components/auth/SignedOutNotice";
import { ProviderButtons, ProviderError } from "@/components/auth/ProviderButtons";

export const metadata: Metadata = {
  title: "Sign in | Commons",
  description: "Sign in to Commons, where your team keeps its decisions and the reasons behind them.",
};

export default function LoginPage() {
  return (
    <AuthLayout
      variant="login"
      eyebrow="Welcome back"
      title="Pick up where the conversation left off."
      description="Return to the questions, replies, and people that move your project forward."
      footer={<p>New to Commons? <AuthSwitchLink href="/register">Create an account</AuthSwitchLink></p>}
    >
      <div className="space-y-5">
        <SignedOutNotice />
        <ProviderError />
        <ProviderButtons />
        <LoginForm />
      </div>
    </AuthLayout>
  );
}
