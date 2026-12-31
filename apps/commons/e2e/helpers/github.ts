import { createHmac, randomUUID } from "node:crypto";

import type { APIRequestContext } from "@playwright/test";

// GitHub in end-to-end tests (work TDD, Test plan): the e2e server runs a
// test-only GitHub App (playwright.config.ts), and specs POST webhook
// deliveries signed with its secret, as GitHub would.
export const E2E_GITHUB_WEBHOOK_SECRET = "e2e-webhook-secret-not-a-real-one-0123456789";

export async function deliverWebhook(request: APIRequestContext, event: string, payload: unknown): Promise<number> {
  const raw = JSON.stringify(payload);
  const signature = `sha256=${createHmac("sha256", E2E_GITHUB_WEBHOOK_SECRET).update(raw).digest("hex")}`;
  const response = await request.post("/api/github/webhook", {
    headers: { "content-type": "application/json", "x-github-event": event, "x-github-delivery": randomUUID(), "x-hub-signature-256": signature },
    data: raw,
  });
  return response.status();
}
