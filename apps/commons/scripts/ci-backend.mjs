#!/usr/bin/env node
// Runs one shard of the backend suites in CI, or checks that every suite has a shard.
//
//   node scripts/ci-backend.mjs <shard>   run the shard's package.json scripts in order
//   node scripts/ci-backend.mjs --check   fail if a test:* script is in no shard, or in two
//   node scripts/ci-backend.mjs --list    print the shard names as a JSON array
//
// Each shard is its own CI job with its own PostgreSQL and Redis, so shards never share
// data. Inside a shard the suites run one after another, as before.
//
// Adding a suite: add its test:* script to package.json and to the shard below with the
// least total time (see the job durations on a recent CI run). A horizon's suites go to
// a "horizons" shard; when one passes about 3 minutes, start a new shard and add it here.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const SHARDS = {
  "core-1": [
    "test:auth",
    "test:workspace-security",
    "test:discussion-security",
    "test:comment-security",
    "test:notification-security",
    "test:integration",
    "test:ratelimit-api",
    "test:decision-db",
    "test:decision-api",
    "test:activity-api",
    "test:search-api",
    "test:home-api",
  ],
  "core-2": [
    "test:decision-review-api",
    "test:reaction-api",
    "test:follow-api",
    "test:pin-api",
    "test:saved-api",
    "test:digest-api",
    "test:files-api",
    "test:invite-api",
    "test:discussion-list-api",
    "test:edit-history-api",
  ],
  "core-3": [
    "test:profile-api",
    "test:preferences-api",
    "test:notification-preferences-api",
    "test:sessions-api",
    "test:two-step-api",
    "test:oauth-api",
    "test:leave-workspace-api",
    "test:account-api",
    "test:email-change-api",
    "test:workspace-settings-api",
  ],
  "horizons-1": ["test:signature-depth-api", "test:live", "test:live-api", "test:premises-api"],
  "horizons-2": ["test:real-time-api"],
  "horizons-3": ["test:knowledge-api"],
  "horizons-4": ["test:work-api"],
  "horizons-5": ["test:intelligence-api"],
  "horizons-6": ["test:enterprise-api"],
};

// Scripts that are not backend suites: other CI jobs run them.
const NOT_BACKEND = new Set(["test:frontend", "test:e2e"]);

function packageScripts() {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  return pkg.scripts ?? {};
}

function check() {
  const scripts = packageScripts();
  const problems = [];
  const owner = new Map();
  for (const [shard, names] of Object.entries(SHARDS)) {
    for (const name of names) {
      if (!(name in scripts)) problems.push(`${shard} lists ${name}, which package.json does not define`);
      if (owner.has(name)) problems.push(`${name} is in both ${owner.get(name)} and ${shard}`);
      owner.set(name, shard);
    }
  }
  for (const name of Object.keys(scripts)) {
    if (name.startsWith("test:") && !NOT_BACKEND.has(name) && !owner.has(name)) {
      problems.push(`${name} is in no shard: add it to SHARDS in scripts/ci-backend.mjs`);
    }
  }
  if (problems.length) {
    for (const problem of problems) console.error(`✖ ${problem}`);
    process.exit(1);
  }
  console.log(`✔ ${owner.size} backend suites in ${Object.keys(SHARDS).length} shards`);
}

function run(shard) {
  const names = SHARDS[shard];
  if (!names) {
    console.error(`Unknown shard "${shard}". Shards: ${Object.keys(SHARDS).join(", ")}`);
    process.exit(2);
  }
  const failed = [];
  for (const name of names) {
    const started = Date.now();
    console.log(`::group::${name}`);
    const result = spawnSync("pnpm", ["run", "--silent", name], { stdio: "inherit", shell: process.platform === "win32" });
    console.log("::endgroup::");
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (result.status === 0) {
      console.log(`✔ ${name} (${seconds} s)`);
    } else {
      // Keep going so one run reports every failing suite in the shard.
      console.log(`::error title=${name} failed::${name} exited with ${result.status ?? result.signal} after ${seconds} s`);
      failed.push(name);
    }
  }
  if (failed.length) {
    console.error(`✖ ${failed.length} of ${names.length} suites failed: ${failed.join(", ")}`);
    process.exit(1);
  }
}

const [arg] = process.argv.slice(2);
if (arg === "--check") check();
else if (arg === "--list") console.log(JSON.stringify(Object.keys(SHARDS)));
else run(arg);
