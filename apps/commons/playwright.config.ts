import { defineConfig, devices } from "@playwright/test";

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
      env: oauthEnv,
    },
  ],
});
