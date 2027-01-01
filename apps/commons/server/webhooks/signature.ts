import { createHmac, randomBytes } from "node:crypto";

// Webhook signatures (H7 FRD, FR-44). The header is
// "t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">", keyed by the whole
// secret as shown ("whsec_…"). For 24 hours after a rotation both secrets
// sign, so the receiver can switch without missing a delivery. The
// developers page documents the same rule (components/marketing/WebhookDocs).

export function mintWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString("base64url")}`;
}

export function signWebhook(body: string, secret: string, timestamp: number): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

// Newest secret first.
export function signatureHeader(body: string, secrets: readonly string[], timestamp: number): string {
  return [`t=${timestamp}`, ...secrets.map((secret) => `v1=${signWebhook(body, secret, timestamp)}`)].join(",");
}
