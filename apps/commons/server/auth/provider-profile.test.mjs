import assert from "node:assert/strict";
import test from "node:test";

import createJiti from "jiti";

// What a new person brings from Google or GitHub (Google and GitHub sign-in
// TDD): the username suggestion (FR-4) and which photos are fetched (FR-5).
const jiti = createJiti(import.meta.url);
const { usernameBase, suggestUsername, photoSource, fetchProviderPhoto } = jiti("./provider-profile.ts");

const none = async () => new Set();

test("the suggestion keeps letters, digits and underscores, lower case, 3 to 30 characters", () => {
  assert.equal(usernameBase({ login: "Maya-O", name: "Maya", email: "m@example.com" }), "maya_o");
  assert.equal(usernameBase({ login: null, name: "Maya  Okafor", email: "m@example.com" }), "maya_okafor");
  assert.equal(usernameBase({ login: null, name: "Zoë Ä.", email: "zoe@example.com" }), "zo_1");
  assert.equal(usernameBase({ login: null, name: "  ", email: "jo.ann@example.com" }), "jo_ann");
  assert.equal(usernameBase({ login: null, name: "李", email: "li@example.com" }), "li_1");
  assert.equal(usernameBase({ login: "a".repeat(40), name: null, email: "x@example.com" }), "a".repeat(30));
  assert.equal(usernameBase({ login: null, name: "___", email: "___@example.com" }), "member");
  for (const name of ["Maya-O", "Maya  Okafor", "李", "a".repeat(40), "x"]) {
    assert.match(usernameBase({ login: name, name: null, email: "x@example.com" }), /^[a-z0-9_]{3,30}$/);
  }
});

test("a taken suggestion gets a numeric suffix that still fits 30 characters", async () => {
  assert.equal(await suggestUsername({ login: "maya", name: null, email: "m@example.com" }, none), "maya");
  assert.equal(await suggestUsername({ login: "maya", name: null, email: "m@example.com" }, async () => new Set(["maya", "maya_2"])), "maya_3");
  const long = "b".repeat(30);
  const suggestion = await suggestUsername({ login: long, name: null, email: "m@example.com" }, async () => new Set([long]));
  assert.equal(suggestion, `${"b".repeat(28)}_2`);
  const all = await suggestUsername({ login: "maya", name: null, email: "m@example.com" }, async (candidates) => new Set(candidates));
  assert.match(all, /^maya_\d{4}$/);
});

test("only the providers' own photo hosts are fetched, over HTTPS, at the profile size", () => {
  assert.equal(photoSource("https://lh3.googleusercontent.com/a/abc=s96-c")?.href, "https://lh3.googleusercontent.com/a/abc=s256-c");
  assert.equal(photoSource("https://avatars.githubusercontent.com/u/42?v=4")?.href, "https://avatars.githubusercontent.com/u/42?v=4&s=256");
  for (const url of [null, "", "not a url", "http://avatars.githubusercontent.com/u/42", "https://evil.example/a.png", "https://avatars.githubusercontent.com.evil.example/u/1", "https://user:pw@lh3.googleusercontent.com/a/x", "https://lh3.googleusercontent.com:8443/a/x", "file:///etc/passwd"]) {
    assert.equal(photoSource(url), null, String(url));
  }
});

test("a photo that is too large, the wrong type, or slow is skipped", async () => {
  const original = globalThis.fetch;
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const reply = { body: jpeg, headers: {} };
  globalThis.fetch = async (url, init) => {
    assert.equal(init.redirect, "error");
    return new Response(reply.body, { status: 200, headers: reply.headers });
  };
  try {
    assert.deepEqual(await fetchProviderPhoto("https://avatars.githubusercontent.com/u/42"), { body: jpeg, ext: "jpg", contentType: "image/jpeg" });
    reply.body = new TextEncoder().encode("<svg></svg>");
    assert.equal(await fetchProviderPhoto("https://avatars.githubusercontent.com/u/42"), null);
    reply.body = new Uint8Array(200_001).fill(0xff);
    assert.equal(await fetchProviderPhoto("https://avatars.githubusercontent.com/u/42"), null);
    globalThis.fetch = async () => { throw new Error("timeout"); };
    assert.equal(await fetchProviderPhoto("https://avatars.githubusercontent.com/u/42"), null);
    assert.equal(await fetchProviderPhoto("https://evil.example/a.jpg"), null);
  } finally {
    globalThis.fetch = original;
  }
});
