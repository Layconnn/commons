"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { AppIcon } from "@/components/common/AppIcon";
import { menuItemClasses } from "@/components/ui/overlay";
import { forgetPushOnThisDevice } from "@/lib/pwa/browser";
import { trpc } from "@/lib/trpc/api-client";

export function SignOutButton() {
  const router = useRouter();
  const { logout } = useAuth();
  const [error, setError] = useState(false);
  const submittingRef = useRef(false);
  const unsubscribePush = trpc.push.unsubscribe.useMutation();

  const signOut = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError(false);
    // Signing out on this device stops its push (real time FR-58).
    await forgetPushOnThisDevice((endpoint) => unsubscribePush.mutateAsync({ endpoint }));
    try {
      await logout.mutateAsync({});
    } catch {
      submittingRef.current = false;
      setError(true);
      return;
    }
    router.replace("/login");
  };

  return (
    <>
      <button type="button" className={`${menuItemClasses} disabled:opacity-60`} onClick={() => void signOut()} disabled={logout.isPending}>
        <AppIcon name="logout" />
        {logout.isPending ? "Signing out..." : "Sign out"}
      </button>
      {error ? <p role="alert" className="px-2 pb-1 text-xs text-danger">Could not sign out. Please try again.</p> : null}
    </>
  );
}
