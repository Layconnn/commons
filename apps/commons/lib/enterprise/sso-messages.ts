// Why a single sign-on attempt or a test stopped (H7 FRD, FR-58, FR-60,
// FR-61; States and copy). The code goes into the address and the admin
// event; people read the sentence. Shared by the server and the client.
export const SSO_FAILURES = {
  expired: "That sign-in link has expired. Please try again.",
  cancelled: "Single sign-on was cancelled. You can try again or use another way.",
  unavailable: "Single sign-on isn't set up for this address.",
  changed: "Single sign-on changed while you were signing in. Please try again.",
  unreachable: "Your identity provider didn't answer. Please try again in a moment.",
  provider: "Your identity provider didn't finish the sign-in. Please try again, or ask your admin.",
  client_rejected: "Your identity provider refused the client id or secret. Ask your admin to check the connection.",
  invalid_token: "Commons couldn't verify your identity provider's answer.",
  no_email: "Your identity provider didn't send an email address.",
  unverified_email: "Your identity provider didn't confirm your email.",
  wrong_domain: "Your identity provider signed you in with an address outside this workspace's verified domains.",
  not_invited: "Ask your admin to invite you.",
  deactivated: "Your organization turned off your access. Ask your admin.",
  guest: "You're a guest in this workspace; ask an admin to make you a member.",
  no_proof: "An account with this email exists, but it has no way left to confirm it's yours. Ask your admin.",
  required: "Your workspace requires single sign-on for your address. Continue with SSO.",
  taken: "That identity is already connected to another Commons account.",
} as const;

export type SsoFailure = keyof typeof SSO_FAILURES;

export function isSsoFailure(value: string | null | undefined): value is SsoFailure {
  return Boolean(value) && Object.hasOwn(SSO_FAILURES, value!);
}

// F9.4: why a password, Google or GitHub sign-in was refused.
export const requiredMessage = (workspace: string, domain: string) => `${workspace} requires single sign-on for ${domain} addresses. Continue with SSO.`;
export const guestMessage = (workspace: string) => `You're a guest in ${workspace}; ask an admin to make you a member.`;

// The address parameter for a code on the sign-in page, and the tab's storage
// key for a sentence that names the workspace (never taken from the address).
export const SSO_ERROR_PREFIX = "sso_";
export const AUTH_NOTICE_KEY = "auth_notice";
