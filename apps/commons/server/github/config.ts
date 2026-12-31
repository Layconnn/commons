import { env } from "../env";

// The GitHub App's configuration (work TDD, GitHub integration; FRD FR-47,
// NFR-12). Every GitHub App feature reads it here: null unless all six
// variables are set, so a half-configured server behaves as not configured
// and nothing errors.

export type GitHubAppConfig = {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  // PEM, with real line breaks.
  privateKey: string;
  webhookSecret: string;
};

// Tests set a configuration (or none) without restarting the process; null
// clears the override, so the environment decides again.
let testConfig: GitHubAppConfig | "none" | null = null;

export function setGitHubAppConfigForTests(config: GitHubAppConfig | "none" | null) {
  testConfig = config;
}

export function githubAppConfig(): GitHubAppConfig | null {
  if (testConfig) return testConfig === "none" ? null : testConfig;
  const { GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET } = env;
  if (!GITHUB_APP_ID || !GITHUB_APP_SLUG || !GITHUB_APP_CLIENT_ID || !GITHUB_APP_CLIENT_SECRET || !GITHUB_APP_PRIVATE_KEY || !GITHUB_WEBHOOK_SECRET) return null;
  return {
    appId: GITHUB_APP_ID,
    slug: GITHUB_APP_SLUG,
    clientId: GITHUB_APP_CLIENT_ID,
    clientSecret: GITHUB_APP_CLIENT_SECRET,
    // Vercel keeps line breaks; a value pasted as one line uses \n escapes.
    privateKey: GITHUB_APP_PRIVATE_KEY.includes("\\n") ? GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n") : GITHUB_APP_PRIVATE_KEY,
    webhookSecret: GITHUB_WEBHOOK_SECRET,
  };
}

export function githubConfigured(): boolean {
  return githubAppConfig() !== null;
}

// Where "Connect GitHub" sends a manager (F12.2); state is signed by row 7.
export function installUrl(state: string): string | null {
  const config = githubAppConfig();
  if (!config) return null;
  return `https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new?state=${encodeURIComponent(state)}`;
}

// "Use an existing installation": GitHub's authorize URL for the App.
export function authorizeUrl(state: string): string | null {
  const config = githubAppConfig();
  if (!config) return null;
  return `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(config.clientId)}&state=${encodeURIComponent(state)}`;
}

// "Manage on GitHub" for an installation (F12.3).
export function manageInstallationUrl(installationId: bigint | number | string, accountType: string, accountLogin: string): string {
  return accountType === "Organization"
    ? `https://github.com/organizations/${encodeURIComponent(accountLogin)}/settings/installations/${installationId}`
    : `https://github.com/settings/installations/${installationId}`;
}
