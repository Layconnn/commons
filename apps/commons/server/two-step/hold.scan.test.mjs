import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Required two-step has no way around it (H7 TDD; FRD FR-84). A person held
// back from a workspace is kept out by the membership helpers, so two things
// must stay true as Commons grows:
//
// 1. Every route that reads the signed-in person runs its work in runAsViewer.
//    (tRPC does it in its base procedure, REST in handleRest.)
// 2. Every read of WorkspaceMember that does not go through a helper either
//    asks about the hold itself, or is listed here with the reason it need not.
//
// A new read fails this test until someone decides which one it is.

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const appRoot = join(serverRoot, "..", "app");

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === "node_modules" || entry === "generated" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) && !entry.endsWith(".d.ts") ? [path] : [];
  });
}
const nameOf = (root, file) => relative(root, file).split(sep).join("/");

const ROUTES_WITHOUT_A_HOLD = {
  "api/auth/csrf/route.ts": "gives the tab its own CSRF token and account id, nothing of a workspace",
  "api/avatars/[...key]/route.ts": "a photo belongs to a person, not to a workspace",
  "start/page.tsx": "only picks an address; the workspace it opens shows the set-up page",
};

test("every route that reads the signed-in person runs as them (FR-84)", () => {
  const missing = sourceFiles(appRoot)
    .filter((file) => /\bresolveAuthenticatedUser\(/.test(readFileSync(file, "utf8")))
    .filter((file) => !/\brunAsViewer\(/.test(readFileSync(file, "utf8")))
    .map((file) => nameOf(appRoot, file));
  assert.deepEqual(missing.sort(), Object.keys(ROUTES_WITHOUT_A_HOLD).sort(), "Wrap the route's work in runAsViewer(user, ...) from server/two-step/requirement.ts.");
});

const READS = [
  /"WorkspaceMember"/g,
  /\bworkspaceMember\s*\.\s*(?:find\w*|count|groupBy|aggregate)\s*\(/g,
  /\bmemberships\s*:\s*\{/g,
  /\bworkspace\s*:\s*\{\s*(?:(?:select|include)\s*:\s*\{\s*)?members\s*:\s*\{/g,
];
const HELD = /\b(fullMemberWhere|hasFullMember|isFullMemberOf|accessMemberWhere|notHeldWhere|notHeldSql)\s*\(/;

// File → how many such reads, and why the person asking can't get in by them.
const REVIEWED = {
  "ai/visits.ts": [1, "the UPDATE goes through prev, which asks"],
  "audit/audit.service.ts": [3, "people in the log; the caller was checked first"],
  "data/export-files.ts": [1, "a background export of the whole workspace"],
  "enterprise/enterprise-export.ts": [1, "the person's own export; exportData takes held workspaces out of it"],
  "enterprise/audit.ts": [1, "the actor's role, for the record"],
  "enterprise/membership.ts": [1, "getAccessRole asks isHeld first"],
  "guests/guest-access.ts": [1, "which of some people are guests"],
  "guests/guest-expiry.ts": [2, "the sweep"],
  "guests/guest-invite.ts": [1, "a count of guests"],
  "guests/guest.service.ts": [3, "other people, after the caller was checked"],
  "live/personal.ts": [1, "where to announce a changed name"],
  "teams/team.service.ts": [1, "the people being added; the caller was checked first"],
  "pages/collab.ts": [1, "the page's readers, each checked"],
  "queue/notification.processor.ts": [1, "stored, and hidden when read"],
  "scim/provision.ts": [2, "SCIM is not a person"],
  "services/account.service.ts": [5, "ownership, closing, and the names of their workspaces"],
  "services/invite.service.ts": [2, "whether they already joined"],
  "services/message.service.ts": [1, "people mentioned"],
  "services/page-notifications/comments.ts": [1, "people mentioned"],
  "services/profile.service.ts": [1, "where to announce a changed name"],
  "services/workspace.access.ts": [1, "getMembershipRole asks isHeld first"],
  "services/workspace.service.ts": [3, "the workspace list, which marks them; whom to tell after a rename or a deletion"],
  "sso/enforcement.ts": [1, "sign-in, before there is a session"],
  "sso/sign-in.ts": [1, "sign-in, before there is a session"],
  "two-step/locks.ts": [1, "the rule itself"],
  "two-step/requirement.ts": [2, "the rule itself"],
  "two-step/rule.service.ts": [2, "the rule itself"],
  "webhooks/outbox.ts": [1, "the actor's role, for the event"],
};

// From the read to the end of its statement, near enough: the lines around it.
function readsWithoutTheHold(text) {
  const lines = text.split(/\r?\n/);
  const found = [];
  for (const pattern of READS) {
    for (const match of text.matchAll(pattern)) {
      const at = text.slice(0, match.index).split(/\r?\n/).length - 1;
      const line = lines[at];
      if (/^\s*(\/\/|\*)/.test(line)) continue;
      // Forward only as far as the statement goes: a blank line or a semicolon ends it.
      let end = at;
      while (end < lines.length - 1 && end - at < 14 && !/;\s*$/.test(lines[end]) && lines[end].trim()) end += 1;
      if (!HELD.test(lines.slice(at, end + 1).join("\n"))) found.push(at + 1);
    }
  }
  return [...new Set(found)].sort((a, b) => a - b);
}

test("every read of a membership asks about the hold, or says why not (FR-84)", () => {
  const problems = [];
  for (const file of sourceFiles(serverRoot)) {
    const name = nameOf(serverRoot, file);
    const lines = readsWithoutTheHold(readFileSync(file, "utf8"));
    const expected = REVIEWED[name]?.[0] ?? 0;
    if (lines.length !== expected) problems.push(`server/${name}: ${lines.length} reads without the hold (lines ${lines.join(", ")}), ${expected} reviewed`);
  }
  assert.deepEqual(problems, [], `Use fullMemberWhere, accessMemberWhere, notHeldWhere or notHeldSql for the caller's own membership, or add the read to REVIEWED with its reason:\n${problems.join("\n")}`);
});

test("the scan catches a read that forgets the hold", () => {
  const sample = [
    "const a = await db.workspaceMember.findFirst({ where: { workspaceId, userId } });",
    "const b = await db.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, userId) });",
    "const c = Prisma.sql`SELECT 1 FROM \"WorkspaceMember\" m WHERE m.\"userId\" = ${userId} AND ${notHeldSql(userId, column)}`;",
    "const d = Prisma.sql`SELECT 1 FROM \"WorkspaceMember\" m WHERE m.\"userId\" = ${userId}`;",
    "const e = { workspace: { select: { members: { where: { userId } } } } };",
  ].join("\n");
  assert.deepEqual(readsWithoutTheHold(sample), [1, 4, 5]);
});
