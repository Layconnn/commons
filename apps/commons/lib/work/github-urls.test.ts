import { describe, expect, it } from "vitest";

import { githubUrlSchema } from "@repo/validators/github";

import { githubRefLabel, isSha, parseGitHubUrl } from "./github-urls";

// GitHub URLs (work TDD, test plan; FRD FR-53, FR-57).

describe("GitHub URLs", () => {
  it("parses pull requests, issues and commits, lower-casing the repository", () => {
    expect(parseGitHubUrl("https://github.com/Acme/Web-App/pull/118")).toEqual({
      kind: "PULL_REQUEST", owner: "Acme", repo: "Web-App", repoFullName: "acme/web-app", number: 118, sha: null,
      url: "https://github.com/Acme/Web-App/pull/118",
    });
    expect(parseGitHubUrl("https://github.com/acme/web/issues/7#issuecomment-1")?.kind).toBe("ISSUE");
    const commit = parseGitHubUrl("https://github.com/acme/web/commit/ABCDEF1234567?diff=split");
    expect(commit).toMatchObject({ kind: "COMMIT", sha: "abcdef1234567", number: null, url: "https://github.com/acme/web/commit/abcdef1234567" });
    expect(parseGitHubUrl("https://github.com/acme/web/pull/118/files")?.number).toBe(118);
  });

  it("refuses anything else", () => {
    for (const bad of [
      "http://github.com/acme/web/pull/1",
      "https://gitlab.com/acme/web/pull/1",
      "https://github.com/acme/web/pulls",
      "https://github.com/acme/web/pull/0",
      "https://github.com/acme/web/commit/abc12",
      "https://github.com/acme/web/commit/xyz1234",
      "https://github.com.evil.example/acme/web/pull/1",
      "javascript:alert(1)",
    ]) {
      expect(parseGitHubUrl(bad), bad).toBeNull();
      expect(githubUrlSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("recognizes SHAs of 7 to 40 hex characters", () => {
    expect(isSha("abc1234")).toBe(true);
    expect(isSha("A".repeat(40))).toBe(true);
    expect(isSha("abc123")).toBe(false);
    expect(isSha("g".repeat(7))).toBe(false);
    expect(isSha("a".repeat(41))).toBe(false);
  });

  it("labels a link without its title", () => {
    expect(githubRefLabel({ repoFullName: "acme/web", number: 12, sha: null })).toBe("acme/web#12");
    expect(githubRefLabel({ repoFullName: "acme/web", number: null, sha: "abcdef1234567890" })).toBe("acme/web@abcdef1");
  });
});
