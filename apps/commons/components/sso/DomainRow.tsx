"use client";

import type { DomainView } from "@repo/validators/enterprise";

import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { CopyField } from "./CopyField";

const time = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const When = ({ value }: { value: Date | string }) => <time dateTime={new Date(value).toISOString()}>{time.format(new Date(value))}</time>;

// One domain (H7 FRD, F9.1, FR-56): verified, or the DNS record that proves
// it with Verify. checked: this row's last Verify found nothing.
export function DomainRow({ domain, checking, checked, problem, onCheck, onRemove, now }: {
  domain: DomainView;
  checking: boolean;
  checked: boolean;
  problem: string | null;
  onCheck: () => void;
  onRemove: () => void;
  // When the page opened, for whether automatic checks go on.
  now: number;
}) {
  const verified = Boolean(domain.verifiedAt);
  const watching = new Date(domain.checkUntil).getTime() > now;
  return <li className="border-t border-border-subtle px-4 py-4 first:border-t-0 sm:px-5">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <h3 className="m-0 min-w-0 text-sm font-semibold text-text-primary wrap-anywhere">{domain.domain}</h3>
      <StatusPill tone={verified ? "decided" : "proposal"}>{verified ? "Verified" : "Waiting for DNS"}</StatusPill>
      <div className="ml-auto flex flex-wrap gap-2">
        {verified ? null : <Button size="sm" disabled={checking} aria-label={`Verify ${domain.domain}`} onClick={onCheck}>{checking ? "Checking…" : "Verify"}</Button>}
        <Button size="sm" variant="ghost" aria-label={`Remove ${domain.domain}`} onClick={onRemove}>Remove</Button>
      </div>
    </div>
    {verified ? <p className="m-0 mt-1 text-xs text-text-muted">Verified <When value={domain.verifiedAt!} /></p> : <>
      <p className="m-0 mt-2 max-w-[70ch] text-[0.8125rem] leading-6 text-text-secondary">Add this TXT record where you manage DNS for {domain.domain}, then verify. DNS changes can take a while to show.</p>
      <div className="mt-3 grid gap-3 @2xl:grid-cols-2">
        <CopyField label="Record name" value={domain.record.name} copyLabel={`Copy record name for ${domain.domain}`} />
        <CopyField label="Record value" value={domain.record.value} copyLabel={`Copy record value for ${domain.domain}`} />
      </div>
      <p className="m-0 mt-3 text-xs leading-5 text-text-muted">
        {domain.lastCheckedAt ? <>Last checked <When value={domain.lastCheckedAt} />. </> : null}
        {watching ? <>Commons also checks every 10 minutes until <When value={domain.checkUntil} />.</> : "Automatic checks have ended. Verify still works."}
      </p>
      {domain.verifiedElsewhere ? <p className="m-0 mt-2 text-sm text-danger">This domain is verified by another workspace.</p> : null}
    </>}
    <div aria-live="polite" className="empty:hidden">
      {problem && !(domain.verifiedElsewhere && !verified) ? <p className="m-0 mt-2 text-sm text-danger">{problem}</p>
        : checked && !verified && !checking ? <p className="m-0 mt-2 text-sm text-text-secondary">The record isn’t there yet. Check the name and value, and try again in a few minutes.</p> : null}
    </div>
  </li>;
}
