"use client";

import { trpc } from "@/lib/trpc/api-client";
import { clearCsrfToken, storeCsrfToken } from "@/lib/trpc/csrf";

export function useAuth() {
  const utils = trpc.useUtils();
  const me = trpc.auth.me.useQuery(undefined, { retry: false, staleTime: 0, refetchOnWindowFocus: true });
  const login = trpc.auth.login.useMutation({
    onSuccess: async (result) => {
      // With two-step on, the code step signs in (verifyTwoStep).
      if (result.twoStep) return;
      storeCsrfToken(result.csrfToken);
      await utils.notification.listForUser.reset();
      await utils.auth.me.invalidate();
    },
  });
  const verifyTwoStep = trpc.auth.verifyTwoStep.useMutation({
    onSuccess: async (result) => {
      storeCsrfToken(result.csrfToken);
      await utils.notification.listForUser.reset();
      await utils.auth.me.invalidate();
    },
  });
  const register = trpc.auth.register.useMutation({
    onSuccess: async (result) => {
      storeCsrfToken(result.csrfToken);
      await utils.notification.listForUser.reset();
      await utils.auth.me.invalidate();
    },
  });
  const logout = trpc.auth.logout.useMutation({
    onSuccess: async () => {
      clearCsrfToken();
      await utils.notification.listForUser.reset();
      await utils.auth.me.invalidate();
    },
  });
  const changePassword = trpc.auth.changePassword.useMutation();

  return {
    login,
    verifyTwoStep,
    register,
    logout,
    changePassword,
    me,
    user: me.data,
    isLoading: me.isLoading,
    isAuthenticated: Boolean(me.data),
  };
}
