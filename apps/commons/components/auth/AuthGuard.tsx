"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { useAuth } from "@/hooks/useAuth";
import { forgetAccount, readCsrfToken, rememberAccount } from "@/lib/trpc/csrf";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";

export function AuthGuard({
  children,
  loadingFallback,
}: {
  children: ReactNode;
  loadingFallback?: ReactNode;
}) {
  const router = useRouter();
  const { me } = useAuth();

  const unauthorized = me.error?.data?.code === "UNAUTHORIZED";
  useEffect(() => {
    if (!unauthorized) return;
    // Signing out here removes the CSRF token first; if it is still there,
    // the session ended elsewhere (Settings > Sessions on another device) or
    // expired, and the sign-in page says so (live updates FR-13).
    const endedElsewhere = Boolean(readCsrfToken());
    forgetAccount();
    router.replace(endedElsewhere ? "/login?signedOut=1" : "/login");
  }, [unauthorized, router]);

  // The account this tab shows: it will not save as another one that signs in
  // from a different tab until it is reloaded.
  const shown = me.isFetching || me.isError ? undefined : me.data?.id;
  useEffect(() => { if (shown) rememberAccount(shown); }, [shown]);

  if (me.isLoading || unauthorized || !me.data && !me.isError) {
    if (loadingFallback) return loadingFallback;
    return <main className="mx-auto max-w-5xl px-6 py-10"><LoadingState label="Checking your session..." /></main>;
  }
  if (me.isError) return <main className="mx-auto max-w-5xl px-6 py-10"><ErrorState title="Could not verify your session" description="Please try again in a moment." onRetry={() => void me.refetch()} retrying={me.isFetching} /></main>;

  return children;
}
