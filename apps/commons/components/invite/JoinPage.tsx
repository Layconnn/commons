"use client";

import { LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ProviderButtons } from "@/components/auth/ProviderButtons";
import { LogoLink } from "@/components/brand/Logo";
import { NoticePage, noticeText, noticeTitle } from "@/components/common/NoticePage";
import { useAuth } from "@/hooks/useAuth";
import { useInviteLink } from "@/hooks/useInvites";

const button = "mk-press inline-flex min-h-[54px] items-center justify-center gap-2 rounded-sm px-[22px] text-[1.0625rem] font-semibold disabled:opacity-60";

// Where an invite link lands (invite links PRD, FR-6 to FR-11): who invited
// you to what, then one click to join; signed out, sign in or register (or
// continue with Google or GitHub, FRD F8) and come back here.
export function JoinPage({ token }: { token: string }) {
  const router = useRouter();
  const auth = useAuth();
  const { describe, join } = useInviteLink(token, !auth.isLoading);
  const here = `/join/${encodeURIComponent(token)}`;
  const invitation = describe.data;
  const signedIn = Boolean(auth.user);

  const guest = invitation?.role === "GUEST";
  // A guest lands on what is shared with them (H7 F4.2).
  const home = (workspaceId: string) => `/workspace/${workspaceId}${guest ? "/shared" : ""}`;
  const onJoin = () => join.mutate({ token }, { onSuccess: (result) => router.push(home(result.workspaceId)) });
  const roleText = guest ? "a guest" : invitation?.role === "ADMIN" ? "an admin" : "a member";

  return <NoticePage logo={<LogoLink width={36} />}>
      {auth.isLoading || describe.isLoading ? <p className="flex items-center gap-2 text-text-secondary" role="status"><LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> Checking your invitation...</p> : null}

      {describe.error ? <>
        <h1 className={noticeTitle}>This invite link no longer works</h1>
        <p className={noticeText}>{describe.error.data?.code === "TOO_MANY_REQUESTS" ? "Too many tries from your network. Wait a minute and open the link again." : "It may have expired, been used up or been revoked. Ask the person who shared it for a new one."}</p>
        <Link href={signedIn ? "/workspace" : "/"} className={`${button} mt-8 border border-control-border text-text-primary hover:bg-surface-hover`}>{signedIn ? "Go to your workspaces" : "About Commons"}</Link>
      </> : null}

      {invitation ? <>
        <h1 className={noticeTitle}>
          {invitation.alreadyMember ? <>You are already in {invitation.workspace.name}</> : <>{invitation.invitedBy ?? "Someone"} invited you to join <span className="wrap-anywhere">{invitation.workspace.name}</span></>}
        </h1>
        <p className={noticeText}>
          {invitation.alreadyMember
            ? "This link does not change your role."
            : signedIn
              ? `You will join as ${roleText}, signed in as ${auth.user?.username}.`
              : `Commons is where the team's discussions and decisions live. You will join as ${roleText}.`}
          {guest && !invitation.alreadyMember ? " You will see only what they shared with you." : null}
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {invitation.alreadyMember
            ? <Link href={home(invitation.workspace.id)} className={`${button} bg-brand-action text-on-brand-action hover:bg-brand-action-hover`}>Open {invitation.workspace.name}</Link>
            : signedIn
              ? <button type="button" onClick={onJoin} disabled={join.isPending || join.isSuccess} className={`${button} bg-brand-action text-on-brand-action hover:bg-brand-action-hover`}>
                {join.isPending || join.isSuccess ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : null}
                {join.isSuccess ? "Opening..." : join.isPending ? "Joining..." : `Join ${invitation.workspace.name}`}
              </button>
              : <>
                <Link href={`/register?next=${encodeURIComponent(here)}`} className={`${button} bg-brand-action text-on-brand-action hover:bg-brand-action-hover`}>Create account</Link>
                <Link href={`/login?next=${encodeURIComponent(here)}`} className={`${button} border border-control-border text-text-primary hover:bg-surface-hover`}>Sign in</Link>
              </>}
        </div>
        {!invitation.alreadyMember && !signedIn ? <div className="mt-3 max-w-[460px]"><ProviderButtons next={here} divider={false} /></div> : null}
        {join.error ? <p role="alert" className="mt-5 text-danger">{join.error.data?.code === "NOT_FOUND" ? "This invite link stopped working. Ask the person who shared it for a new one." : "Could not join. Try again."}</p> : null}
      </> : null}
  </NoticePage>;
}
