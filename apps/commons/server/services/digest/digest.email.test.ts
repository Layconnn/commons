// @vitest-environment node
import { describe, expect, it } from "vitest";

import { IN_BRIEF_NOTE, renderDigest } from "./digest.email";
import type { Digest } from "./digest.service";

// "In brief" in the digest email (H6 FRD F9, FR-44): first in the HTML and
// the plain text, each sentence followed by links to what it cites, escaped
// like everything else; without briefs the email is exactly as before.
const base = (overrides: Partial<Digest> = {}): Digest => ({
  user: { id: "u1", name: "Maya", email: "maya@example.test" },
  generatedAt: new Date("2027-01-02T06:00:00Z"),
  needs: { items: [], total: 0 },
  revisitsDue: { items: [], total: 0 },
  openQuestions: { items: [], total: 0 },
  decided: [{ decisionId: "d1", workspace: { id: "w1", name: "Platform" }, question: "Launch on Friday", action: "FINALIZED", actor: "Sam", at: new Date("2027-01-02T03:00:00Z"), replacement: null, files: 0, outcome: null } as Digest["decided"][number]],
  activity: [{ workspace: { id: "w1", name: "Platform" }, discussions: 1, replies: 2, decisions: 1 }],
  briefs: [],
  empty: false,
  subject: "Commons: 1 decision",
  ...overrides,
});

const briefs: Digest["briefs"] = [
  {
    workspace: { id: "w1", name: "Platform & Co" },
    sentences: [
      { text: "The team decided to launch on Friday after <b>two</b> reviews.", links: [{ label: "Decision", href: "/workspace/w1/decisions/d1" }, { label: "#launch", href: "/workspace/w1/c/c1" }] },
      { text: "Pricing for the free plan is still open.", links: [{ label: "Discussion", href: "/workspace/w1/discussions/x1" }] },
    ],
  },
  { workspace: { id: "w2", name: "Marketing" }, sentences: [{ text: "The launch page was rewritten.", links: [{ label: "Page", href: "/workspace/w2/pages/p1" }] }] },
];

const links = { baseUrl: "https://commons.example" };

describe("the digest email's In brief", () => {
  it("opens the HTML with each workspace's sentences and their links, escaped", () => {
    const { html } = renderDigest(base({ briefs }), links);
    const at = html.indexOf(">In brief<");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(html.indexOf("Decided in the last day"));
    expect(html).toContain("Platform &amp; Co");
    expect(html).toContain("after &lt;b&gt;two&lt;/b&gt; reviews.");
    expect(html).not.toContain("<b>two</b>");
    expect(html).toContain('<a href="https://commons.example/workspace/w1/decisions/d1"');
    expect(html).toContain(">#launch</a>");
    expect(html).toContain('href="https://commons.example/workspace/w2/pages/p1"');
    expect(html).toContain(IN_BRIEF_NOTE);
    // Workspace order is kept.
    expect(html.indexOf("Platform &amp; Co")).toBeLessThan(html.indexOf(">Marketing<"));
  });

  it("opens the plain text with the same sentences and full links", () => {
    const { text } = renderDigest(base({ briefs }), links);
    const lines = text.split("\n");
    expect(lines.slice(0, 11)).toEqual([
      "Good morning, Maya",
      "Here is what happened in your workspaces in the last day.",
      "",
      "IN BRIEF",
      "Platform & Co",
      "- The team decided to launch on Friday after <b>two</b> reviews.",
      "  Decision: https://commons.example/workspace/w1/decisions/d1",
      "  #launch: https://commons.example/workspace/w1/c/c1",
      "- Pricing for the free plan is still open.",
      "  Discussion: https://commons.example/workspace/w1/discussions/x1",
      "Marketing",
    ]);
    expect(text.indexOf(IN_BRIEF_NOTE)).toBeLessThan(text.indexOf("DECIDED IN THE LAST DAY"));
  });

  it("leaves the email unchanged without briefs, and never changes the subject", () => {
    const without = renderDigest(base(), links);
    expect(without.html).not.toContain("In brief");
    expect(without.text).not.toContain("IN BRIEF");
    expect(without.text.split("\n")[3]).toBe("DECIDED IN THE LAST DAY");
    const withBriefs = renderDigest(base({ briefs }), links);
    expect(withBriefs.subject).toBe(without.subject);
  });

  it("carries the mark and the redesign's colours", () => {
    const { html } = renderDigest(base({ briefs }), links);
    expect(html).toContain('src="https://commons.example/icons/email-mark.png"');
    for (const color of ["#F7F7F2", "#192D20", "#8F3026"]) expect(html).toContain(color);
    for (const color of ["#F6F2E8", "#FFFDF7", "#B44F45", "#D9D2BF", "#55665A"]) expect(html).not.toContain(color);
  });
});
