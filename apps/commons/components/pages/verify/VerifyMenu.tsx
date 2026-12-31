"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { BadgeCheck, CalendarDays, ChevronDown, CircleOff } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { VERIFY_MAX_DAYS, type PageMeta } from "@repo/validators/page";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { usePageVerifyActions } from "@/hooks/usePageVerify";
import { addDays, localToday } from "@/lib/follow-through-dates";
import { formatDay } from "@/lib/pages/labels";
import { VERIFY_PRESETS } from "@/lib/pages/verification";

import { verifyError, VERIFY_DATE_PROBLEM } from "./verifyUI";

// Verify, verify again and remove verification (knowledge FRD, F13, FR-59,
// FR-62, FR-63), for the page's owner and workspace managers. Private pages,
// templates and pages in the trash have no menu (the server refuses them
// too). A page without an owner asks for one first. The result is announced
// politely; other tabs follow through page.changed.
export type VerifyMenuProps = { page: PageMeta };

const itemClasses = `${menuItemClasses} cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-60`;

export function canShowVerifyMenu(page: PageMeta): boolean {
  return page.viewer.canVerify && page.access !== "PRIVATE" && !page.isTemplate && !page.archivedAt;
}

export function VerifyMenu({ page }: VerifyMenuProps) {
  const { verify, remove } = usePageVerifyActions(page.id);
  const [choosingDate, setChoosingDate] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  if (!canShowVerifyMenu(page)) return null;

  const verified = Boolean(page.verification);
  const busy = verify.isPending || remove.isPending;
  const error = verifyError(verify.error ?? remove.error);
  const verifyFor = (days: 30 | 90 | 180 | 365) => {
    remove.reset();
    verify.mutate({ pageId: page.id, days }, { onSuccess: (result) => setAnnouncement(`Verified until ${formatDay(result.verifiedUntil)}.`) });
  };
  const removeVerification = () => {
    verify.reset();
    remove.mutate({ pageId: page.id }, { onSuccess: () => setAnnouncement("Verification removed.") });
  };

  return <>
    <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
      <Menu.Trigger asChild>
        <Button size="sm" variant="ghost" disabled={busy} icon={<BadgeCheck size={15} aria-hidden="true" />}>
          {busy ? "Saving…" : verified ? "Verification" : "Verify"} <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-60 p-1`}>
            {!page.owner ? <Menu.Item value="needs-owner" disabled unstyled className={itemClasses}>
              Choose an owner before verifying
            </Menu.Item> : <>
              <p aria-hidden="true" className="m-0 px-2.5 pb-1 pt-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-text-muted">{verified ? "Verify again for" : "Verify for"}</p>
              {VERIFY_PRESETS.map((preset) => <Menu.Item key={preset.days} value={`days-${preset.days}`} onSelect={() => verifyFor(preset.days)} unstyled className={itemClasses}>
                <BadgeCheck size={15} aria-hidden="true" /><span>{verified ? "Verify again for" : "Verify for"} <span className="font-medium text-text-primary">{preset.label}</span></span>
              </Menu.Item>)}
              <Menu.Item value="until" onSelect={() => setChoosingDate(true)} unstyled className={itemClasses}>
                <CalendarDays size={15} aria-hidden="true" />Verify until a date…
              </Menu.Item>
            </>}
            {verified ? <>
              <hr aria-hidden="true" className="my-1 border-border-subtle" />
              <Menu.Item value="remove" onSelect={removeVerification} unstyled className={itemClasses}>
                <CircleOff size={15} aria-hidden="true" />Remove verification
              </Menu.Item>
            </> : null}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
    {error ? <p role="alert" className="m-0 basis-full text-right text-sm text-danger">{error}</p> : null}
    <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
    {choosingDate ? <VerifyUntilDialog
      pageId={page.id}
      onClose={() => setChoosingDate(false)}
      onVerified={(until) => { setChoosingDate(false); setAnnouncement(`Verified until ${formatDay(until)}.`); }}
    /> : null}
  </>;
}

// "Verify until a date…": a day from tomorrow up to two years ahead (FR-59).
export function VerifyUntilDialog({ pageId, onClose, onVerified }: { pageId: string; onClose: () => void; onVerified: (until: Date) => void }) {
  const { verify } = usePageVerifyActions(pageId);
  const ids = { date: useId(), hint: useId(), problem: useId() };
  const [today] = useState(() => localToday());
  const min = addDays(today, 1);
  const max = addDays(today, VERIFY_MAX_DAYS);
  const [until, setUntil] = useState(() => addDays(today, 90));
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (verify.isPending) return;
    if (!until || until < min || until > max) { setProblem(VERIFY_DATE_PROBLEM); return; }
    setProblem(null);
    verify.mutate({ pageId, until }, { onSuccess: (result) => onVerified(new Date(result.verifiedUntil)) });
  };

  const error = problem ?? verifyError(verify.error);
  return <Modal title="Verify until a date" description="Readers see this page as verified until then. On that day you're reminded to review it." onClose={onClose} busy={verify.isPending}>
    <form onSubmit={submit} noValidate aria-label="Verify until a date" className="space-y-5">
      <div>
        <label htmlFor={ids.date} className="block text-sm font-medium text-text-primary">Verified until</label>
        <input
          id={ids.date} type="date" required min={min} max={max} value={until}
          onChange={(event) => { setUntil(event.target.value); setProblem(null); verify.reset(); }}
          aria-invalid={Boolean(error)} aria-describedby={[ids.hint, error ? ids.problem : null].filter(Boolean).join(" ")}
          className="mt-1.5 min-h-10 w-full rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 sm:w-auto"
        />
        <p id={ids.hint} className="m-0 mt-1.5 text-xs text-text-muted">From tomorrow up to two years ahead.</p>
        {error ? <p id={ids.problem} role="alert" className="m-0 mt-2 text-sm text-danger">{error}</p> : null}
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" disabled={verify.isPending} onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={verify.isPending} icon={<BadgeCheck size={15} aria-hidden="true" />}>{verify.isPending ? "Verifying…" : "Verify"}</Button>
      </div>
    </form>
  </Modal>;
}
