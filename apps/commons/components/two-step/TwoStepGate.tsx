"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/integrations/webhooks/ConfirmDialog";
import { RecoveryCodes, SetUp } from "@/components/settings/TwoStepSettings";
import { Button, buttonClasses } from "@/components/ui/Button";
import { trpc } from "@/lib/trpc/api-client";

// In place of a workspace that requires two-step sign-in, for someone who
// doesn't have it (H7 FRD, F9b.2, FR-82): which workspace, why, and the same
// set-up as in their own settings. `onSettingUp` keeps this on screen after
// the code is accepted, so the recovery codes are not lost to the workspace
// opening behind them.
export function TwoStepGate({ workspaceId, workspaceName, onSettingUp }: {
  workspaceId: string;
  workspaceName: string;
  onSettingUp: (settingUp: boolean) => void;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const status = trpc.security.twoStep.useQuery();
  const leave = trpc.workspace.leave.useMutation();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [step, setStep] = useState<"why" | "set-up" | "codes">("why");
  const [leaving, setLeaving] = useState(false);
  const [opening, setOpening] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  // A new step starts at its heading, for the keyboard and screen readers.
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    heading.current?.focus();
  }, [step]);

  const open = async () => {
    setOpening(true);
    // The workspace first, so this page gives way to it and not to an error.
    await Promise.all([utils.workspace.getById.invalidate({ workspaceId }), utils.workspace.listForUser.invalidate()]);
    onSettingUp(false);
    setOpening(false);
    void utils.invalidate();
  };
  const confirmLeave = () => leave.mutate({ workspaceId }, {
    onSuccess: () => {
      router.push("/workspace");
      void utils.workspace.listForUser.invalidate();
    },
  });

  const alreadyOn = step === "why" && status.data?.enabled;
  return <div className="mx-auto w-full min-w-0 max-w-[44rem] pb-10 pt-2 sm:pt-8">
    <h1 ref={heading} tabIndex={-1} className="type-canopy-title m-0 wrap-anywhere text-[2rem] !outline-none sm:text-[2.5rem]">
      {step === "codes" ? "Two-step sign-in is on" : step === "set-up" ? "Set up two-step sign-in" : `${workspaceName} requires two-step sign-in`}
    </h1>
    {step === "why" ? <>
      <p className="m-0 mt-4 max-w-[62ch] text-base leading-7 text-text-secondary">
        {alreadyOn ? <>Two-step sign-in is on for your account, so you can open {workspaceName} now.</>
          : <>The owner asks everyone in {workspaceName} for a code from their phone as well as their usual sign-in, so a stolen password isn’t enough to get in. You haven’t turned it on yet.</>}
      </p>
      {alreadyOn ? null : <p className="m-0 mt-3 max-w-[62ch] text-sm leading-6 text-text-secondary">You need an authenticator app, and it takes about a minute. You’ll go straight to the page you asked for afterwards. Your other workspaces and your settings work as usual.</p>}
      <div className="mt-7 flex flex-wrap gap-2">
        {alreadyOn ? <Button variant="primary" disabled={opening} onClick={() => void open()}>{opening ? "Opening…" : `Open ${workspaceName}`}</Button>
          : <Button variant="primary" onClick={() => { onSettingUp(true); setStep("set-up"); }}>Set up two-step</Button>}
        <Link href="/workspace" className={buttonClasses()}>Go to Home</Link>
      </div>
      <p className="m-0 mt-10 border-t border-border-subtle pt-4 text-sm text-text-secondary">
        Don’t need this workspace any more? <button type="button" onClick={() => { leave.reset(); setLeaving(true); }} className="min-h-9 font-semibold text-brand-link underline underline-offset-2 hover:decoration-2 pointer-coarse:min-h-11">Leave {workspaceName}</button>
      </p>
    </> : step === "set-up" ? <>
      <p className="m-0 mt-3 text-sm leading-6 text-text-secondary">For your Commons account. {workspaceName} opens when you’re done.</p>
      <SetUp onCancel={() => { onSettingUp(false); setStep("why"); void status.refetch(); }} onEnabled={(next) => { setCodes(next); setStep("codes"); void utils.security.twoStep.invalidate(); }} />
    </> : <RecoveryCodes codes={codes ?? []} doneLabel={opening ? "Opening…" : `Open ${workspaceName}`} busy={opening} onDone={() => void open()} />}
    {leaving ? <ConfirmDialog title={`Leave ${workspaceName}?`} confirm="Leave workspace" working="Leaving…" danger busy={leave.isPending}
      error={leave.error ? leave.error.data?.code === "CONFLICT" ? "Transfer ownership before leaving this workspace." : "Could not leave the workspace. Please try again." : null}
      onClose={() => setLeaving(false)} onConfirm={confirmLeave}>
      <p className="m-0">You’ll lose access to its discussions and decisions. An admin can add you back.</p>
    </ConfirmDialog> : null}
  </div>;
}
