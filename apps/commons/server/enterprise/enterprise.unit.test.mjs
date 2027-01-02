import assert from "node:assert/strict";
import { createServer } from "node:http";
import test, { after } from "node:test";

import createJiti from "jiti";

// The enterprise foundation's helpers without a database (H7 TDD, Foundation):
// sealing, tokens, redaction, secret stripping, the capability resolver, the
// actor context and the outbound request guard. No test reaches a real host:
// lookups are injected and the only server is this process's own.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:5432/unused";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
delete process.env.SECRETS_ENCRYPTION_KEY;
delete process.env.OAUTH_TEST_ISSUER;

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { seal, unseal } = jiti("./seal.ts");
const { mintToken, parseToken, tokenPrefix, hashTokenSecret } = jiti("./tokens.ts");
const { redactTokens, redactReport } = jiti("./redact.ts");
const { stripSecrets } = jiti("./audit.ts");
const { runWithVia, currentVia } = jiti("./actor-context.ts");
const { resolveCapabilities, authorityFor, holdsCapability } = jiti("./capabilities.ts");
const { DEFAULT_LOWEST } = jiti("../../lib/enterprise/capabilities.ts");
const net = jiti("./net.ts");
const { redis } = jiti("../cache/redis.ts");

after(() => redis.disconnect());

test("sealed values round trip, differ each time, and fail for another purpose or when changed", () => {
  const one = seal("whsec_value", "webhook-secret");
  const two = seal("whsec_value", "webhook-secret");
  assert.ok(one.startsWith("v1:"));
  assert.notEqual(one, two);
  assert.ok(!one.includes("whsec_value"));
  assert.equal(unseal(one, "webhook-secret"), "whsec_value");
  assert.throws(() => unseal(one, "sso-client-secret"));
  const flipped = `${one.slice(0, -2)}${one.endsWith("AA") ? "BB" : "AA"}`;
  assert.throws(() => unseal(flipped, "webhook-secret"));
  assert.throws(() => unseal("plain", "webhook-secret"));
});

test("tokens parse back, keep only a hash, and are recognised by kind", () => {
  for (const [kind, prefix] of [["PERSONAL", "pat"], ["WORKSPACE", "ws"], ["SCIM", "scim"]]) {
    const token = mintToken(kind);
    assert.ok(token.display.startsWith(`cmns_${prefix}_`));
    assert.deepEqual(parseToken(token.display), { kind, id: token.id, secret: token.secret });
    assert.equal(token.secretHash, hashTokenSecret(token.secret));
    assert.ok(!token.secretHash.includes(token.secret));
    assert.equal(token.lastFour, token.secret.slice(-4));
    assert.ok(!tokenPrefix(kind, token.id).includes(token.id));
  }
  for (const raw of ["", "cmns_pat_short", "Bearer x", `${mintToken("PERSONAL").display}x`, mintToken("PERSONAL").display.replace("pat", "abc")]) assert.equal(parseToken(raw), null, raw);
});

test("tokens and signing secrets never leave in a log line or an error report", () => {
  const token = mintToken("PERSONAL").display;
  assert.equal(redactTokens(`Authorization: Bearer ${token}`), "Authorization: Bearer cmns_[redacted]");
  // Built here, so no scanner reads it as a real secret.
  const signingSecret = "whsec_" + "x".repeat(26);
  const report = { message: `failed with ${token}`, extra: { list: [`x ${token}`, 1, null], secret: signingSecret } };
  report.extra.self = report;
  redactReport(report);
  assert.equal(report.message, "failed with cmns_[redacted]");
  assert.deepEqual(report.extra.list, ["x cmns_[redacted]", 1, null]);
  assert.equal(report.extra.secret, "whsec_[redacted]");
});

test("audit details lose every key named like a secret, at any depth", () => {
  assert.deepEqual(
    stripSecrets({ name: "ci-bot", tokenName: "ci", clientSecret: "x", nested: { accessToken: "x", password: "x", kept: 1 }, list: [{ code: "x", ok: true }] }),
    { name: "ci-bot", tokenName: "ci", nested: { kept: 1 }, list: [{ ok: true }] },
  );
});

test("the actor context defaults to the app, and the outermost one wins", async () => {
  assert.deepEqual(currentVia(), { via: "APP", viaRef: null, viaLabel: null });
  await runWithVia({ via: "API", viaRef: "tok", viaLabel: "ci-bot" }, async () => {
    await Promise.resolve();
    assert.deepEqual(currentVia(), { via: "API", viaRef: "tok", viaLabel: "ci-bot" });
    runWithVia({ via: "AUTOMATION", viaRef: "rule" }, () => assert.equal(currentVia().via, "API"));
  });
  assert.equal(currentVia().via, "APP");
});

test("capabilities resolve from role, policy and grants; team-own grants need the team", () => {
  const inputs = (lowest = {}, grants = []) => ({ lowest: { ...DEFAULT_LOWEST, ...lowest }, grants });
  assert.equal(holdsCapability(resolveCapabilities("MEMBER", inputs()), "FINALIZE_DECISION"), false);
  assert.equal(authorityFor(resolveCapabilities("MEMBER", inputs({ FINALIZE_DECISION: "MEMBER" })), "FINALIZE_DECISION"), "role:MEMBER");
  assert.equal(holdsCapability(resolveCapabilities("ADMIN", inputs({ FINALIZE_DECISION: "OWNER" })), "FINALIZE_DECISION"), false);
  const all = resolveCapabilities("MEMBER", inputs({}, [{ capability: "FINALIZE_DECISION", teamId: "t1", scope: "ALL" }, { capability: "FINALIZE_DECISION", teamId: null, scope: "ALL" }]));
  assert.equal(authorityFor(all, "FINALIZE_DECISION"), "grant:person");
  const own = resolveCapabilities("MEMBER", inputs({}, [{ capability: "FINALIZE_DECISION", teamId: "t1", scope: "TEAM_OWN" }]));
  assert.equal(authorityFor(own, "FINALIZE_DECISION"), null);
  assert.equal(authorityFor(own, "FINALIZE_DECISION", { decisionTeamId: "t2" }), null);
  assert.equal(authorityFor(own, "FINALIZE_DECISION", { decisionTeamId: "t1" }), "grant:team:t1");
  // A capability that cannot be granted ignores a stray row.
  assert.equal(holdsCapability(resolveCapabilities("MEMBER", inputs({}, [{ capability: "EXPORT_WORKSPACE", teamId: null, scope: "ALL" }])), "EXPORT_WORKSPACE"), false);
  assert.equal(holdsCapability(null, "CREATE_DISCUSSION"), false);
});

test("internal addresses are refused in every spelling", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "[::1]", "nonsense"]) {
    assert.equal(net.isBlockedAddress(ip), true, ip);
  }
  for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"]) assert.equal(net.isBlockedAddress(ip), false, ip);
});

test("URLs need https, no credentials, an allowed port and a public host", () => {
  const reason = (url) => { const result = net.checkPublicUrl(url); return result.ok ? "ok" : result.reason; };
  assert.equal(reason("https://hooks.example.com/commons"), "ok");
  assert.equal(reason("https://hooks.example.com:8443/commons"), "ok");
  assert.equal(reason("http://hooks.example.com"), "scheme");
  assert.equal(reason("ftp://hooks.example.com"), "scheme");
  assert.equal(reason("https://a:b@hooks.example.com"), "credentials");
  assert.equal(reason("https://hooks.example.com:22"), "port");
  assert.equal(reason("not a url"), "invalid");
  for (const host of ["localhost", "metadata.google.internal", "127.0.0.1", "2130706433", "0x7f.1", "[::1]", "[::ffff:10.0.0.1]"]) assert.equal(reason(`https://${host}/`), "address", host);
});

test("a public name that resolves to an internal address is refused before connecting", async () => {
  const limits = { timeoutMs: 2_000, maxBytes: 1024 };
  net.setResolverForTests(async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }]);
  try {
    await assert.rejects(net.resolvePublic("rebind.example.com"), { code: "refused_address" });
    await assert.rejects(net.safeRequest("https://rebind.example.com/", {}, limits), { code: "refused_address" });
    await assert.rejects(net.safeFetch("https://rebind.example.com/", {}, limits), { code: "refused_address" });
  } finally {
    net.setResolverForTests(null);
  }
});

test("requests stop at the byte limit and the time limit, and never follow a redirect", async (t) => {
  let followed = 0;
  const server = createServer((request, response) => {
    if (request.url === "/redirect") { response.writeHead(302, { location: "/target" }).end(); return; }
    if (request.url === "/target") { followed += 1; response.end("target"); return; }
    if (request.url === "/slow") return;
    if (request.url === "/empty") { response.writeHead(204).end(); return; }
    response.end("x".repeat(5_000));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const limits = { timeoutMs: 1_000, maxBytes: 1_000 };
  await assert.rejects(net.safeRequest(`${origin}/`, {}, limits), { code: "invalid_url" }, "not a test origin yet");
  net.allowTestOrigin(origin);
  const big = await net.safeRequest(`${origin}/big`, {}, limits);
  assert.deepEqual([big.status, big.body.length, big.truncated], [200, 1_000, true]);
  await assert.rejects(net.safeFetch(`${origin}/big`, {}, limits), { code: "too_large" });
  assert.equal((await net.safeFetch(`${origin}/empty`, {}, limits)).status, 204);
  assert.equal((await net.safeRequest(`${origin}/redirect`, {}, limits)).status, 302);
  await assert.rejects(net.safeFetch(`${origin}/redirect`, {}, limits), { code: "redirect" });
  await assert.rejects(net.safeRequest(`${origin}/slow`, {}, { timeoutMs: 200, maxBytes: 1_000 }), { code: "timeout" });
  assert.equal(followed, 0);
});
