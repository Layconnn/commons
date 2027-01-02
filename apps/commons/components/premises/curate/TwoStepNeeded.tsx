import { ButtonLink } from "@/components/ui/Button";
import { PageIntro } from "@/components/ui/PageIntro";

// A listed curator without two-step sign-in (FR-17). Everyone else gets a 404.
export function TwoStepNeeded() {
  return <div className="min-w-0">
    <PageIntro eyebrow="Public Premises" title="Turn on two-step sign-in first" />
    <p className="mt-6 max-w-[62ch] text-base text-text-secondary">What you publish here is public, so a password alone is not enough. Turn on two-step sign-in to look after premises, then come back to this page.</p>
    <ButtonLink href="/settings/security/two-step" variant="primary" className="mt-5">Turn on two-step sign-in</ButtonLink>
  </div>;
}
