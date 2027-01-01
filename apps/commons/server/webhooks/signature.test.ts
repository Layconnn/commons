// @vitest-environment node
import { createHmac, timingSafeEqual } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { VERIFY_EXAMPLE } from "../../lib/enterprise/webhook-example";
import { newEventId, subjectUrl, webhookBody, webhookData } from "./payload";
import { mintWebhookSecret, signatureHeader, signWebhook } from "./signature";

// The published example, run as it is (H7 NFR-11).
const isFromCommons = new Function("createHmac", "timingSafeEqual", VERIFY_EXAMPLE.replace(/^import .*$/m, "").replace("export function", "return function"))(createHmac, timingSafeEqual) as
  (body: string, header: string, secret: string) => boolean;
const nowSeconds = () => Math.floor(Date.now() / 1000);

describe("webhook signatures (H7 FR-44)", () => {
  it("signs the timestamp and body with the secret", () => {
    // A fixed answer, so the rule cannot change unnoticed.
    expect(signWebhook('{"a":1}', "whsec_test", 1_700_000_000)).toBe(createHmac("sha256", "whsec_test").update('1700000000.{"a":1}').digest("hex"));
    expect(signatureHeader("{}", ["whsec_test"], 5)).toMatch(/^t=5,v1=[0-9a-f]{64}$/);
  });

  it("mints a whsec_ secret of 32 random bytes", () => {
    const secret = mintWebhookSecret();
    expect(Buffer.from(secret.slice("whsec_".length), "base64url")).toHaveLength(32);
    expect(mintWebhookSecret()).not.toBe(secret);
  });

  it("passes the example on the developers page, with one secret or two", () => {
    const [next, old] = [mintWebhookSecret(), mintWebhookSecret()];
    const header = signatureHeader("{}", [next, old], nowSeconds());
    expect(header.match(/v1=/g)).toHaveLength(2);
    expect(isFromCommons("{}", header, next)).toBe(true);
    expect(isFromCommons("{}", header, old)).toBe(true);
  });

  it("fails the example for a changed body, another secret or an old request", () => {
    const secret = mintWebhookSecret();
    const header = signatureHeader("{}", [secret], nowSeconds());
    expect(isFromCommons('{"x":1}', header, secret)).toBe(false);
    expect(isFromCommons("{}", header, mintWebhookSecret())).toBe(false);
    expect(isFromCommons("{}", signatureHeader("{}", [secret], nowSeconds() - 301), secret)).toBe(false);
  });
});

describe("webhook payloads (H7 FR-43)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sends only the listed summary fields", () => {
    expect(webhookData({ question: "Which database?", status: "DECIDED", authority: "role:ADMIN", overrideReason: "Ada is away", waitingFor: 2 })).toEqual({ question: "Which database?", status: "DECIDED", authority: "role:ADMIN" });
    // Excerpts and notes are people's own words; an invite's name may hold an email.
    expect(webhookData({ discussionId: "d1", title: "Search", excerpt: "Secret text" })).toEqual({ discussionId: "d1", title: "Search" });
    expect(webhookData({ question: "Q", response: "OBJECTED", note: "Too slow" })).toEqual({ question: "Q", response: "OBJECTED" });
    expect(webhookData({ member: "Ada", inviteName: "for ada@example.test" })).toEqual({ member: "Ada" });
    expect(webhookData(null)).toEqual({});
  });

  it("links the subject the way the activity feed does", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://commons.test/");
    const link = (kind: string, subjectType: string, data = {}) => subjectUrl({ workspaceId: "w1", kind, subjectType, subjectId: "s1" }, data);
    expect(link("DECISION_FINALIZED", "DECISION")).toBe("https://commons.test/workspace/w1/decisions/s1");
    expect(link("COMMENT_CREATED", "COMMENT", { discussionId: "d1" })).toBe("https://commons.test/workspace/w1/discussions/d1");
    expect(link("TASK_CREATED", "TASK", { key: "COM-4" })).toBe("https://commons.test/workspace/w1/tasks/COM-4");
    expect(link("POLL_CLOSED", "POLL", { conversationId: "c1" })).toBe("https://commons.test/workspace/w1/c/c1");
    expect(link("TEAM_CREATED", "TEAM", { handle: "platform" })).toBe("https://commons.test/workspace/w1/teams/platform");
    expect(link("DECISION_DELETED", "DECISION")).toBeNull();
  });

  it("writes the same body whatever order the database gives its keys", () => {
    const body = webhookBody({
      data: {}, id: "evt_1", type: "ping", actor: { id: null, via: "APP", name: "Commons", role: null, guest: false },
      subject: { id: "s", url: null, type: "webhook" }, createdAt: "2027-01-04T09:30:00.000Z", workspace: { id: "w", name: "Acme" },
    });
    expect(body).toBe('{"id":"evt_1","type":"ping","createdAt":"2027-01-04T09:30:00.000Z","workspace":{"id":"w","name":"Acme"},"actor":{"id":null,"name":"Commons","role":null,"via":"APP","guest":false},"subject":{"type":"webhook","id":"s","url":null},"data":{}}');
    expect(newEventId()).toMatch(/^evt_[A-Za-z0-9_-]{24}$/);
  });
});
