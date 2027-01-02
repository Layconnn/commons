import type {
  GitHubClient,
  GitHubCommit,
  GitHubInstallationInfo,
  GitHubIssue,
  GitHubPull,
  GitHubRepo,
  PublishFilesInput,
  PublishFilesResult,
} from "./client";

// An in-memory GitHub for tests (work TDD, Test plan; FRD NFR-12): CI has no
// GitHub, so suites seed installations, repositories, pull requests, issues
// and commits here and read back the calls Commons made (comments, publishes).
// Install it with setGitHubClientForTests(new FakeGitHubClient()).

export type FakeCall = { method: keyof GitHubClient; args: unknown[] };

export class FakeGitHubClient implements GitHubClient {
  installations: GitHubInstallationInfo[] = [];
  repositories = new Map<number, GitHubRepo[]>();
  // userToken -> installation ids it can access.
  userAccess = new Map<string, number[]>();
  // code -> userToken.
  codes = new Map<string, string>();
  pulls = new Map<string, GitHubPull>();
  issues = new Map<string, GitHubIssue>();
  commits = new Map<string, GitHubCommit>();
  // "<repo>@<sha>" -> pull request numbers.
  commitPulls = new Map<string, number[]>();
  comments = new Map<number, { repo: string; issueNumber: number; body: string }>();
  published: { installationId: number; repo: string; input: PublishFilesInput }[] = [];
  calls: FakeCall[] = [];
  // Makes every call fail, as an unreachable GitHub would.
  down = false;
  private nextCommentId = 1000;
  private nextPull = 900;

  private record(method: keyof GitHubClient, args: unknown[]) {
    this.calls.push({ method, args });
    if (this.down) throw new Error("GitHub is unreachable (fake).");
  }

  private static key(repo: string, id: string | number) {
    return `${repo.toLowerCase()}#${id}`;
  }

  addPull(repo: string, pull: GitHubPull) {
    this.pulls.set(FakeGitHubClient.key(repo, pull.number), pull);
  }

  addIssue(repo: string, issue: GitHubIssue) {
    this.issues.set(FakeGitHubClient.key(repo, issue.number), issue);
  }

  addCommit(repo: string, commit: GitHubCommit) {
    this.commits.set(FakeGitHubClient.key(repo, commit.sha.toLowerCase()), commit);
  }

  async appInstallations() {
    this.record("appInstallations", []);
    return this.installations;
  }

  async installationRepositories(installationId: number) {
    this.record("installationRepositories", [installationId]);
    return this.repositories.get(installationId) ?? [];
  }

  async userInstallations(userToken: string) {
    this.record("userInstallations", [userToken]);
    const ids = new Set(this.userAccess.get(userToken) ?? []);
    return this.installations.filter((installation) => ids.has(installation.installationId));
  }

  async exchangeCode(code: string) {
    this.record("exchangeCode", [code]);
    const userToken = this.codes.get(code);
    if (!userToken) throw new Error("Bad verification code (fake).");
    return { userToken };
  }

  async getPull(installationId: number, repo: string, number: number) {
    this.record("getPull", [installationId, repo, number]);
    return this.pulls.get(FakeGitHubClient.key(repo, number)) ?? null;
  }

  async getIssue(installationId: number, repo: string, number: number) {
    this.record("getIssue", [installationId, repo, number]);
    return this.issues.get(FakeGitHubClient.key(repo, number)) ?? null;
  }

  async getCommit(installationId: number, repo: string, sha: string) {
    this.record("getCommit", [installationId, repo, sha]);
    const wanted = sha.toLowerCase();
    for (const [key, commit] of this.commits) {
      if (key.startsWith(`${repo.toLowerCase()}#`) && commit.sha.toLowerCase().startsWith(wanted)) return commit;
    }
    return null;
  }

  async pullsForCommit(installationId: number, repo: string, sha: string) {
    this.record("pullsForCommit", [installationId, repo, sha]);
    const wanted = sha.toLowerCase();
    for (const [key, numbers] of this.commitPulls) {
      const [keyRepo, keySha] = key.split("@");
      if (keyRepo === repo.toLowerCase() && keySha && keySha.startsWith(wanted)) return numbers;
    }
    return [];
  }

  async createComment(installationId: number, repo: string, issueNumber: number, body: string) {
    this.record("createComment", [installationId, repo, issueNumber, body]);
    const id = this.nextCommentId++;
    this.comments.set(id, { repo: repo.toLowerCase(), issueNumber, body });
    return { id };
  }

  async updateComment(installationId: number, repo: string, commentId: number, body: string) {
    this.record("updateComment", [installationId, repo, commentId, body]);
    const comment = this.comments.get(commentId);
    if (!comment) throw new Error("Not Found (fake).");
    comment.body = body;
  }

  async publishFiles(installationId: number, repo: string, input: PublishFilesInput): Promise<PublishFilesResult> {
    this.record("publishFiles", [installationId, repo, input]);
    const previous = this.published.find((entry) => entry.repo === repo.toLowerCase() && entry.input.branch === input.branch);
    this.published.push({ installationId, repo: repo.toLowerCase(), input });
    const pullNumber = previous ? this.nextPull : ++this.nextPull;
    return { pullUrl: `https://github.com/${repo}/pull/${pullNumber}`, pullNumber, createdPull: !previous, commitSha: "f".repeat(40) };
  }
}
