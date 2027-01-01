"use client";

import Link from "next/link";

import { LogoLink } from "@/components/brand/Logo";
import { NoticePage, noticeText, noticeTitle } from "@/components/common/NoticePage";
import { useUnsubscribeLink } from "@/hooks/useDigest";

// Where "Stop daily digests" links in the email land (daily digest PRD,
// FR-10). Opening the link changes nothing, so link scanners in mail systems
// cannot unsubscribe anyone; the member confirms, and can undo.
export function UnsubscribePage({ token }: { token: string }) {
  const { describe, apply } = useUnsubscribeLink(token);
  const target = describe.data?.scope === "workspace" ? `digests for ${describe.data.workspaceName}` : "daily digests";
  const stopped = apply.isSuccess && !apply.variables?.undo;
  const restored = apply.isSuccess && apply.variables?.undo;
  const button = "mk-press inline-flex min-h-[54px] items-center justify-center gap-2 rounded-sm px-[22px] text-[1.0625rem] font-semibold disabled:opacity-60";

  return <NoticePage logo={<LogoLink width={36} />}>
      {describe.isLoading ? <p className="text-text-secondary" role="status">Checking your link...</p> : null}
      {describe.error ? <>
        <h1 className={noticeTitle}>This link has expired</h1>
        <p className={noticeText}>Unsubscribe links work for 60 days. You can change your email settings after signing in.</p>
        <Link href="/settings/notifications/digest" className="mt-6 inline-flex min-h-11 items-center font-semibold underline decoration-1 underline-offset-[5px] hover:decoration-2">Email settings</Link>
      </> : null}
      {describe.data && !apply.isSuccess ? <>
        <h1 className={noticeTitle}>Stop {target}?</h1>
        <p className={noticeText}>{describe.data.scope === "workspace" ? `Your daily digest will leave out ${describe.data.workspaceName}. Your other workspaces stay in it.` : "You will not get the daily email from Commons any more. Everything stays available in the app."}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <button type="button" disabled={apply.isPending} onClick={() => apply.mutate({ token, undo: false })} className={`${button} bg-brand-action text-on-brand-action hover:bg-brand-action-hover`}>{apply.isPending ? "Stopping..." : `Stop ${target}`}</button>
          <Link href="/workspace" className={`${button} max-sm:!px-0 text-text-primary underline decoration-1 underline-offset-[5px] hover:bg-surface-hover`}>Keep them</Link>
        </div>
      </> : null}
      {stopped ? <div role="status">
        <h1 className={noticeTitle}>Done</h1>
        <p className={noticeText}>You will not get {target} any more.</p>
        <button type="button" disabled={apply.isPending} onClick={() => apply.mutate({ token, undo: true })} className={`${button} mt-8 border border-control-border text-text-primary hover:bg-surface-hover`}>Undo</button>
      </div> : null}
      {restored ? <div role="status">
        <h1 className={noticeTitle}>Turned back on</h1>
        <p className={noticeText}>You will get {target} again.</p>
      </div> : null}
      {apply.error ? <p role="alert" className="mt-5 text-danger">That did not work. Try again, or change your email settings after signing in.</p> : null}
  </NoticePage>;
}
