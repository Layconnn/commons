import assert from "node:assert/strict";
import test from "node:test";

import createJiti from "jiti";

// Public Premises, row A6, without a database: what may be published, when a
// text counts as another one, and a finding in words (FR-10, FR-19, FR-27).
const jiti = createJiti(import.meta.url);
const { unwatched } = jiti("../../lib/premises/watched.ts");
const { premiseFiles } = jiti("../../premises/index.ts");
const { premiseFileSchema } = jiti("../../lib/premises/schema.ts");
const { changedParts, fromFile, parseContent, stable } = jiti("./content.ts");
const { findingWords } = jiti("./finding-words.ts");

test("a premise that still holds is public only while a daily check watches it", () => {
  const holds = { answer: "HOLDS", checkKind: "END_DATE" };
  assert.match(unwatched(holds), /nobody is watching/);
  assert.match(unwatched(holds, false), /nobody is watching/);
  assert.equal(unwatched(holds, true), null);
  assert.match(unwatched({ answer: "HOLDS", checkKind: null }, true), /no daily check/);
  for (const live of [true, false]) assert.equal(unwatched({ answer: "NO_LONGER", checkKind: null }, live), null);
});

const redis = premiseFileSchema.parse(premiseFiles.find((file) => file.number === 31));

test("the hash covers every word the curator reads, and the order of keys does not matter", () => {
  const before = fromFile(redis);
  const hash = (change) => fromFile({ ...redis, ...change }).contentHash;
  for (const change of [{ why: "x" }, { statement: "x" }, { answer: "HOLDS" }, { changedOn: "2024-03-21" }, { sourceUrl: "https://x.test/" }, { instead: "Valkey" }, { evidence: [{ ...redis.evidence[0], quote: "x" }] }, { match: { names: ["x"] } }]) {
    assert.notEqual(hash(change), before.contentHash, JSON.stringify(change));
  }
  assert.equal(hash({ examples: { match: ["a", "b", "c"], noMatch: ["d", "e", "f"] } }), before.contentHash, "test sentences are not text");
  assert.equal(stable({ b: 1, a: { d: undefined, c: [1, null] } }), stable({ a: { c: [1, null] }, b: 1 }));
  // As jsonb gives it back: other key order.
  const stored = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(before.content).reverse())));
  assert.deepEqual(changedParts({ content: stored, sourceUrl: before.sourceUrl }, before), []);
  assert.deepEqual(changedParts({ content: { ...stored, why: "Old", evidence: [] }, sourceUrl: "https://old.test/" }, before), ["why it matters", "the quotes", "the source's address"]);
  for (const file of premiseFiles) parseContent(fromFile(premiseFileSchema.parse(file)).content);
});

test("a finding is said in words, whatever the check left behind (FR-19)", () => {
  const base = { target: {}, before: {}, observed: {}, statement: "PostgreSQL is open source", sourceUrl: "https://example.test/", foundOn: new Date("2027-05-01T09:00:00Z") };
  const license = findingWords({ ...base, checkKind: "REPO_LICENSE", target: { repo: "postgres/postgres", repoId: 1 }, before: { path: "COPYRIGHT", sha: "a", spdx: "NOASSERTION" }, observed: { path: "COPYRIGHT", sha: "b", spdx: "MIT" } });
  assert.equal(license.whatChanged, "The license file in postgres/postgres is not the one we last accepted.");
  assert.equal(license.compareUrl, "https://github.com/postgres/postgres/commits/HEAD/COPYRIGHT");
  assert.equal(license.suggestion.changedOn, "2027-05-01");
  const ended = findingWords({ ...base, checkKind: "END_DATE", target: { endsOn: "2027-04-30" } });
  assert.deepEqual([ended.whatChanged, ended.suggestion.changedOn], ["Its end date, 30 April 2027, has passed.", "2027-04-30"]);
  assert.match(findingWords({ ...base, checkKind: "NPM_DEPRECATED", target: { package: "request" }, observed: { deprecated: "Use fetch" } }).observed, /Use fetch/);
  assert.match(findingWords({ ...base, checkKind: "REPO_ARCHIVED", target: { repo: "a/b" } }).whatChanged, /archived/);
  for (const checkKind of [null, "REPO_LICENSE", "END_DATE", "NPM_DEPRECATED", "REPO_ARCHIVED"]) {
    for (const junk of [null, 4, "x", [], { repo: 1, endsOn: "soon" }]) {
      const words = findingWords({ ...base, checkKind, target: junk, before: junk, observed: junk });
      assert.ok(words.whatChanged && words.suggestion.summary);
      assert.doesNotMatch(words.whatChanged, /undefined|null|sha/);
    }
  }
});
