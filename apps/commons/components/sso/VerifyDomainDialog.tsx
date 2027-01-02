"use client";

import type { DomainView } from "@repo/validators/enterprise";

import { ActionModal } from "@/components/common/ActionModal";
import { CopyField } from "./CopyField";

const time = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const When = ({ value }: { value: Date | string }) => <time dateTime={new Date(value).toISOString()}>{time.format(new Date(value))}</time>;

// The DNS record that proves a domain, and the button that checks it (H7 FRD,
// F9.1, FR-56). checked: the last check found nothing.
export function VerifyDomainDialog({ domain, checking, checked, problem, onCheck, onClose, now }: {
  domain: DomainView;
  checking: boolean;
  checked: boolean;
  problem: string | null;
  onCheck: () => void;
  onClose: () => void;
  // When the page opened, for whether automatic checks go on.
  now: number;
}) {
  const watching = new Date(domain.checkUntil).getTime() > now;
  const error = domain.verifiedElsewhere ? "This domain is verified by another workspace." : problem;
  return <ActionModal title={`Verify ${domain.domain}`} description={`Add this TXT record where you manage DNS for ${domain.domain}, then check it. DNS changes can take a while to show.`}
    confirmLabel="Check now" busyLabel="Checking…" busy={checking} error={error} onClose={onClose} onConfirm={onCheck}>
    <div className="grid gap-3">
      <CopyField label="Record name" value={domain.record.name} copyLabel={`Copy record name for ${domain.domain}`} />
      <CopyField label="Record value" value={domain.record.value} copyLabel={`Copy record value for ${domain.domain}`} />
    </div>
    <p className="m-0 mt-3 text-xs leading-5 text-text-muted">
      {domain.lastCheckedAt ? <>Last checked <When value={domain.lastCheckedAt} />. </> : null}
      {watching ? <>Commons also checks every 10 minutes until <When value={domain.checkUntil} />.</> : "Automatic checks have ended. You can still check it here."}
    </p>
    <div aria-live="polite" className="empty:hidden">
      {!error && checked && !checking ? <p className="m-0 mt-2 text-sm text-text-secondary">The record isn’t there yet. Check the name and value, and try again in a few minutes.</p> : null}
    </div>
  </ActionModal>;
}
