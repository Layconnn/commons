import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  // Rate limits (@upstash/ratelimit) speak Upstash's REST API. Locally and in
  // CI, the serverless-redis-http container in front of the Redis above.
  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(16),
  TRUSTED_PROXY_TOKEN: z.string().min(16).optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
  SENTRY_DSN: z.string().url().optional(),
  RUN_WORKER_IN_API: z.string().optional(),
  NOTIFICATION_QUEUE_DRIVER: z.enum(["vercel", "bullmq"]).optional(),
  // Daily digest (daily digest PRD). Without RESEND_API_KEY nothing is sent.
  RESEND_API_KEY: z.string().min(1).optional(),
  DIGEST_FROM: z.string().min(3).optional(),
  // "allowlist" (default) sends only to DIGEST_ALLOWLIST; "all" needs a verified domain.
  DIGEST_DELIVERY: z.enum(["allowlist", "all"]).default("allowlist"),
  DIGEST_ALLOWLIST: z.string().optional(),
  // Shared with the scheduler (GitHub Actions) that starts each daily run.
  DIGEST_RUN_SECRET: z.string().min(32).optional(),
  // File uploads (file uploads PRD). Without all four, attaching is switched off.
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  R2_BUCKET: z.string().min(1).optional(),
  // Local runs and end-to-end tests only: keep files in this folder instead.
  FILES_LOCAL_DIR: z.string().min(1).optional(),
  // Encrypts authenticator secrets (two-step sign-in). Falls back to a key
  // derived from JWT_SECRET; set it before rotating JWT_SECRET.
  TOTP_ENCRYPTION_KEY: z.string().min(32).optional(),
  // Live updates (live updates TDD). "ably" in production with ABLY_API_KEY;
  // "local" (Redis pub/sub + a stream route) for development and CI. Unset:
  // off, and pages behave as they did before live updates.
  LIVE_DRIVER: z.enum(["ably", "local"]).optional(),
  // Sign up and sign in with Google and GitHub (Google and GitHub sign-in
  // TDD). A provider's button shows only when both of its values are set.
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  // Tests only: the stand-in provider's base URL. Refused in production.
  OAUTH_TEST_ISSUER: z.string().url().optional(),
  ABLY_API_KEY: z.string().regex(/^[^.:]+\.[^.:]+:.+$/, "ABLY_API_KEY must look like app.key:secret").optional(),
  // Real time (H3 TDD, Rollout). All optional: without them features degrade,
  // never break. QStash calls the due runner at each scheduled item's time;
  // without QSTASH_TOKEN, items wait for the 5-minute sweep.
  QSTASH_TOKEN: z.string().min(1).optional(),
  QSTASH_URL: z.string().url().optional(),
  QSTASH_CURRENT_SIGNING_KEY: z.string().min(1).optional(),
  QSTASH_NEXT_SIGNING_KEY: z.string().min(1).optional(),
  // Web push (VAPID). Without all three, Devices and push says push isn't set up.
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().regex(/^(mailto:|https:\/\/)/, "VAPID_SUBJECT must be a mailto: or https:// address").optional(),
  // Work (H5 TDD, Rollout): the GitHub App, separate from the sign-in app
  // above. All six or none: without them GitHub settings say it isn't set up,
  // the webhook answers 503, and manual links still work (FR-47, NFR-12).
  GITHUB_APP_ID: z.string().regex(/^\d+$/, "GITHUB_APP_ID is the App's numeric id").optional(),
  GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9-]+$/, "GITHUB_APP_SLUG is the last part of https://github.com/apps/<slug>").optional(),
  GITHUB_APP_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_APP_CLIENT_SECRET: z.string().min(1).optional(),
  // The .pem contents; real line breaks or \n escapes.
  GITHUB_APP_PRIVATE_KEY: z.string().min(1).optional(),
  GITHUB_WEBHOOK_SECRET: z.string().min(16).optional(),
  // Intelligence (H6 TDD, Rollout). All optional: without the key every AI
  // surface says "AI isn't set up on this server" and everything else works
  // (NFR-3). AI_MODEL_ID overrides the default in server/ai/config.ts;
  // AI_DATA_TERMS is "paid" only once the key's project is on Google's paid
  // tier; AI_DAILY_CAP is the app-wide daily request cap (default 500).
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
  AI_MODEL_ID: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,80}$/, "AI_MODEL_ID is a model id such as gemini-flash-lite-latest").optional(),
  AI_DATA_TERMS: z.enum(["free", "paid"]).optional(),
  AI_DAILY_CAP: z.coerce.number().int().min(0).max(100_000).optional(),
  // Tests and CI only: the deterministic fake model (server/ai/fake-model.ts).
  // Refused on Vercel Production below.
  AI_FAKE_MODEL: z.enum(["0", "1"]).optional(),
  // Enterprise (H7 TDD, Foundation; FR-5). Seals SSO client secrets and
  // webhook signing secrets (server/enterprise/seal.ts). Optional: without it
  // the key is derived from JWT_SECRET, so set it before rotating JWT_SECRET.
  SECRETS_ENCRYPTION_KEY: z.string().min(32).optional(),
  // Public Premises (FR-17): the account ids that may publish premises and
  // confirm changes, separated by commas. Not a secret. Read by
  // server/premises/curator.ts: unset or malformed means nobody, and never
  // stops the app from starting.
  PREMISE_CURATORS: z.string().optional(),
});

export const env = envSchema.parse(process.env);

// The fake model answers every AI request without Google: never in production.
if (env.AI_FAKE_MODEL === "1" && process.env.VERCEL_ENV === "production") {
  throw new Error("AI_FAKE_MODEL is not allowed in production.");
}
