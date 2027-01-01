import { SSO_FLOW_SECONDS } from "../../lib/enterprise/limits";
import { env } from "../env";
import { serializeCookie } from "./cookies";

// The SSO flow's state, only for the callback (H7 TDD, Single sign-on).
// SameSite=Lax for the same reason as server/utils/oauth-cookies.ts.
export const SSO_FLOW_COOKIE = "sso_flow";

const base = { httpOnly: true, sameSite: "lax", secure: env.NODE_ENV === "production", path: "/api/auth/sso" } as const;

export const buildSsoFlowCookie = (state: string): string => serializeCookie(SSO_FLOW_COOKIE, state, { ...base, maxAge: SSO_FLOW_SECONDS });
export const clearSsoFlowCookie = (): string => serializeCookie(SSO_FLOW_COOKIE, "", { ...base, maxAge: 0 });
