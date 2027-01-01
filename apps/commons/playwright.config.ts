import { generateKeyPairSync } from "node:crypto";

import { defineConfig, devices } from "@playwright/test";

import { E2E_CURATOR_ID } from "./e2e/helpers/curator";
import { E2E_GITHUB_WEBHOOK_SECRET } from "./e2e/helpers/github";

// Smoke tests drive a production build (`next build` first) on its own port.
// They need PostgreSQL, Redis and the variables in docs/DEVELOPMENT.md.
const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${port}`;
const oauthPort = Number(process.env.OAUTH_STANDIN_PORT ?? 3199);
const oauthIssuer = `http://localhost:${oauthPort}`;
// Test-only client ids for the stand-in; never real keys.
const oauthEnv = {
  OAUTH_TEST_ISSUER: oauthIssuer,
  GOOGLE_CLIENT_ID: "e2e-google",
  GOOGLE_CLIENT_SECRET: "e2e-google-not-secret",
  GITHUB_CLIENT_ID: "e2e-github",
  GITHUB_CLIENT_SECRET: "e2e-github-not-secret",
};
// A test-only GitHub App (work TDD, Test plan; e2e/work/github.spec.ts signs
// webhook deliveries with this secret). Its API calls go to the stand-in
// through OAUTH_TEST_ISSUER, which answers 404, so nothing reaches GitHub and
// links read from GitHub show as Unknown.
const githubAppEnv = {
  GITHUB_APP_ID: "1",
  GITHUB_APP_SLUG: "commons-e2e",
  GITHUB_APP_CLIENT_ID: "e2e-github-app",
  GITHUB_APP_CLIENT_SECRET: "e2e-github-app-not-secret",
  GITHUB_APP_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey,
  GITHUB_WEBHOOK_SECRET: E2E_GITHUB_WEBHOOK_SECRET,
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    // A stand-in Google and GitHub (Google and GitHub sign-in FRD, NFR-8).
    {
      command: "node e2e/helpers/oauth-provider.mjs",
      url: `${oauthIssuer}/health`,
      reuseExistingServer: !process.env.CI,
      env: { OAUTH_STANDIN_PORT: String(oauthPort), ...oauthEnv },
    },
    {
      command: `pnpm exec next start -p ${port}`,
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      // The deterministic fake model (intelligence TDD, Test plan): AI flows
      // run end to end without Google. Every workspace still starts with AI
      // off; the env check refuses AI_FAKE_MODEL on Vercel Production.
      // PREMISE_CURATORS: the one account that e2e/premises makes with this id.
      env: { ...oauthEnv, ...githubAppEnv, AI_FAKE_MODEL: "1", PREMISE_CURATORS: E2E_CURATOR_ID },
    },
  ],
});
