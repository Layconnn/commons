import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Guests fail closed (H7 TDD, Foundation; FRD FR-2, NFR-2). A guest holds a
// WorkspaceMember row, so any read of that table that does not exclude them
// would let a guest in. Every such read in server/** must go through the
// helpers in server/enterprise/membership.ts (fullMemberWhere, hasFullMember,
// isFullMemberOf, fullMemberSql, getAccessRole, fullMemberRole,
// fullMemberIds), or carry a "// membership: full" or
// "// membership: guest-aware" comment on its line or the line above (in SQL,
// "-- membership: full" at the end of the line), saying
// the read already keeps guests out or deliberately includes them.

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = join(here, "..");

// The helpers themselves, getMembershipRole, and the member writes in the workspace service.
const EXEMPT = new Set(["enterprise/membership.ts", "services/workspace.access.ts", "services/workspace.service.ts"]);

const PATTERNS = [
  { name: "SQL on \"WorkspaceMember\"", regex: /"WorkspaceMember"/g },
  { name: "Prisma workspaceMember access", regex: /\bworkspaceMember\s*\.\s*[a-zA-Z]+\s*\(/g, call: true },
  { name: "user.memberships relation", regex: /\bmemberships\s*:\s*\{/g },
  { name: "workspace.members relation", regex: /\bworkspace\s*:\s*\{\s*(?:(?:select|include)\s*:\s*\{\s*)?members\s*:\s*\{/g },
  { name: "loaded workspace.members", regex: /\.workspace\.members\b/g },
];

const CLASSIFIED = /(?:\/\/|--)\s*membership:\s*(full|guest-aware)\b/;
const HELPERS = /\b(fullMemberWhere|hasFullMember|isFullMemberOf)\s*\(/;

function sourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry === "node_modules" || entry === "generated") continue;
      files.push(...sourceFiles(path));
    } else if (entry.endsWith(".ts") && !/\.test\.tsx?$/.test(entry) && !entry.endsWith(".d.ts")) {
      files.push(path);
    }
  }
  return files;
}

// The text of a call's argument list, from the "(" that ends the match.
function callArguments(text, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex, index + 1);
    }
  }
  return text.slice(openIndex);
}

export function unclassifiedReads(text) {
  const lines = text.split(/\r?\n/);
  const lineOf = (index) => text.slice(0, index).split(/\r?\n/).length;
  const found = [];
  for (const pattern of PATTERNS) {
    for (const match of text.matchAll(pattern.regex)) {
      const line = lineOf(match.index);
      const here = lines[line - 1] ?? "";
      const above = lines[line - 2] ?? "";
      if (CLASSIFIED.test(here) || CLASSIFIED.test(above)) continue;
      if (pattern.call && HELPERS.test(callArguments(text, match.index + match[0].length - 1))) continue;
      found.push({ line, pattern: pattern.name, text: here.trim() });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

test("every WorkspaceMember read in server/** is classified as full or guest-aware (H7 FR-2, NFR-2)", () => {
  const problems = [];
  for (const file of sourceFiles(serverRoot)) {
    const rel = relative(serverRoot, file).split(sep).join("/");
    if (EXEMPT.has(rel)) continue;
    for (const item of unclassifiedReads(readFileSync(file, "utf8"))) {
      problems.push(`server/${rel}:${item.line} ${item.pattern}: ${item.text}`);
    }
  }
  assert.deepEqual(problems, [], `Use the helpers in server/enterprise/membership.ts or add a "// membership: full" / "// membership: guest-aware" comment:\n${problems.join("\n")}`);
});

test("the scan catches unclassified reads and accepts classified ones", () => {
  const sample = [
    "const a = await db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });",
    "const b = await db.workspaceMember.findMany({ where: fullMemberWhere(workspaceId) });",
    "// membership: guest-aware (erasure removes every membership)",
    "await tx.workspaceMember.deleteMany({ where: { userId } });",
    "const c = await prisma.decision.findFirst({ where: { workspace: { members: { some: { userId } } } } });",
    "const d = await prisma.decision.findFirst({ where: { workspace: { members: hasFullMember(userId) } } });",
    "const e = Prisma.sql`SELECT 1 FROM \"WorkspaceMember\" m`;",
    "const f = await prisma.user.findMany({ where: { memberships: { some: { workspaceId } } } });",
    "const g = row.workspace.members[0]; // membership: full",
  ].join("\n");
  assert.deepEqual(unclassifiedReads(sample).map((item) => item.line), [1, 5, 7, 8]);
});
