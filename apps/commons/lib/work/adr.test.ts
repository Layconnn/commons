import { describe, expect, it } from "vitest";

import type { DecisionType } from "@repo/validators/decision";

import { adrFileName, adrSlug, formatAdrNumber, parseDecisionNumber, renderAdr, renderAdrIndex, yamlString, type AdrDecision } from "./adr";

// ADR rendering (work TDD, test plan; FRD FR-72 to FR-74): file names, YAML
// escaping, sections per decision type (snapshots), names off, relative links.

const ORIGIN = "https://commons.example";
const W = "c000000000000000000000001";

function decision(overrides: Partial<AdrDecision> = {}): AdrDecision {
  return {
    id: "c000000000000000000000007",
    workspaceId: W,
    number: 7,
    question: "Which database do we run on?",
    outcome: "PostgreSQL on Neon.",
    status: "DECIDED",
    type: "ADR",
    createdAt: new Date("2027-01-02T10:00:00Z"),
    decidedAt: new Date("2027-01-05T15:30:00Z"),
    supersededAt: null,
    rationale: null,
    alternatives: null,
    followUp: null,
    templateFields: null,
    matrix: null,
    confidence: null,
    reversibility: null,
    assumptions: [],
    dissents: [],
    deciders: [],
    source: null,
    supersedes: null,
    supersededBy: null,
    links: [],
    tasks: [],
    pulls: [],
    ...overrides,
  };
}

const full = (type: DecisionType, templateFields: Record<string, string> | null, extra: Partial<AdrDecision> = {}) => decision({
  type,
  templateFields,
  confidence: "HIGH",
  reversibility: "COSTLY",
  matrix: {
    criteria: [{ id: "cost", label: "Cost", weight: 2 }, { id: "ops", label: "Ops | effort", weight: 1 }],
    options: [{ id: "pg", label: "PostgreSQL", scores: { cost: 4, ops: 5 } }, { id: "my", label: "MySQL", scores: { cost: 4, ops: 3 } }],
    chosenOptionId: "pg",
  },
  assumptions: [{ text: "Traffic stays under 1k rps", state: "HOLDING", note: null }, { text: "The free tier is enough", state: "FAILED", note: "We hit the limit in March" }],
  dissents: [{ authorLabel: "Grace Hopper", body: "MySQL is what the team knows.\nWe will pay for it later." }],
  deciders: ["Ada Lovelace", "Linus Torvalds"],
  source: { title: "Database choice", url: `${ORIGIN}/workspace/${W}/discussions/c000000000000000000000020` },
  supersedes: { id: "c000000000000000000000003", number: 3, question: "Use SQLite for now" },
  links: [{ label: "Depends on", ref: { id: "c000000000000000000000004", number: 4, question: "Host on Vercel" } }],
  tasks: [{ key: "COM-12", title: "Provision the Neon project", status: "DONE" }, { key: "COM-13", title: "Move the data", status: "IN_PROGRESS" }],
  pulls: [{ label: "acme/app#118", title: "Switch to Neon", url: "https://github.com/acme/app/pull/118", state: "MERGED" }],
  ...extra,
});

describe("file names", () => {
  it("pads the number to four digits and slugs the question in ASCII", () => {
    expect(formatAdrNumber(7)).toBe("0007");
    expect(formatAdrNumber(12345)).toBe("12345");
    expect(adrFileName(7, "Which database do we run on?")).toBe("0007-which-database-do-we-run-on.md");
    expect(adrSlug("Déployer l'API à Zürich")).toBe("deployer-l-api-a-zurich");
    expect(adrSlug("日本語だけ")).toBe("decision");
  });

  it("keeps slugs to 60 characters, cut at a word", () => {
    const slug = adrSlug("We will adopt a strictly typed event bus for every service that publishes domain events");
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith("-")).toBe(false);
    expect(slug).toBe("we-will-adopt-a-strictly-typed-event-bus-for-every-service");
  });
});

describe("front matter", () => {
  it("escapes quotes and backslashes and removes line breaks", () => {
    expect(yamlString('Use "tabs" \\ spaces\nnow')).toBe('"Use \\"tabs\\" \\\\ spaces now"');
    expect(yamlString("a\u2028b\u0007c")).toBe('"a bc"');
  });

  it("cannot be broken out of by a question", () => {
    const text = renderAdr(decision({ question: 'Evil"\n---\nstatus: hacked' }), { names: true, linkMode: "absolute", origin: ORIGIN });
    const front = text.split("\n---\n")[0]!;
    expect(front).toContain('title: "Evil\\" --- status: hacked"');
    expect(text.match(/^status:/gm)).toHaveLength(1);
  });

  it("shows Superseded by its replacement's number", () => {
    const text = renderAdr(decision({ status: "SUPERSEDED", supersededAt: new Date("2027-02-01T00:00:00Z"), supersededBy: { id: "c000000000000000000000012", number: 12, question: "Use CockroachDB" } }), { names: true, linkMode: "absolute", origin: ORIGIN });
    expect(text).toContain('status: "Superseded by 0012"');
    expect(text).toContain(`Superseded by [0012. Use CockroachDB](${ORIGIN}/workspace/${W}/decisions/c000000000000000000000012) on 2027-02-01.`);
  });

  it("uses the created date for proposals", () => {
    const text = renderAdr(decision({ status: "PROPOSED", decidedAt: null }), { names: true, linkMode: "absolute", origin: ORIGIN });
    expect(text).toContain('status: "Proposed"');
    expect(text).toContain("date: 2027-01-02");
  });
});

describe("sections per type", () => {
  const options = { names: true, linkMode: "absolute" as const, origin: ORIGIN };
  it("ADR", () => {
    expect(renderAdr(full("ADR", { context: "We need a database.", consequences: "We depend on Neon." }, { alternatives: "SQLite, MySQL." }), options)).toMatchSnapshot();
  });
  it("GENERAL", () => {
    expect(renderAdr(full("GENERAL", null, { rationale: "It is what we know.", followUp: "Write the runbook." }), options)).toMatchSnapshot();
  });
  it("RFC", () => {
    expect(renderAdr(full("RFC", { summary: "One event bus.", motivation: "Services talk past each other.", proposal: "Use NATS.", drawbacks: "One more system.", openQuestions: "Who runs it?" }), options)).toMatchSnapshot();
  });
  it("PRODUCT", () => {
    expect(renderAdr(full("PRODUCT", { problem: "People forget decisions.", bet: "A record they trust.", successMetric: "Weekly active readers." }), options)).toMatchSnapshot();
  });
  it("POLICY", () => {
    expect(renderAdr(full("POLICY", { scope: "Every service.", rule: "Two reviewers.", exceptions: "Hotfixes." }), options)).toMatchSnapshot();
  });
  it("INCIDENT", () => {
    expect(renderAdr(full("INCIDENT", { impact: "Logins failed for 20 minutes.", cause: "An expired certificate.", fix: "Renewed it.", prevention: "Automatic renewal." }), options)).toMatchSnapshot();
  });

  it("keeps the order of sections and leaves empty ones out", () => {
    const text = renderAdr(full("ADR", { context: "C", consequences: "Q" }), options);
    const headings = [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(headings).toEqual(["Status", "Context", "Decision", "Consequences", "Alternatives considered", "Confidence and reversibility", "Assumptions", "Dissent", "Delivery", "Links"]);
    const bare = renderAdr(decision({ outcome: null }), options);
    expect([...bare.matchAll(/^## (.+)$/gm)].map((match) => match[1])).toEqual(["Status"]);
  });

  it("marks the chosen option and escapes table cells", () => {
    const text = renderAdr(full("ADR", { context: "C" }), options);
    expect(text).toContain("| Option | Cost (×2) | Ops \\| effort (×1) | Total |");
    expect(text).toContain("| **PostgreSQL** (chosen) | 4 | 5 | 13 |");
    expect(text).toContain("| MySQL | 4 | 3 | 11 |");
  });
});

describe("names", () => {
  it("leaves every name out when names are off", () => {
    const text = renderAdr(full("ADR", { context: "C" }), { names: false, linkMode: "absolute", origin: ORIGIN });
    expect(text).not.toContain("Ada Lovelace");
    expect(text).not.toContain("Linus Torvalds");
    expect(text).not.toContain("Grace Hopper");
    expect(text).not.toContain("deciders:");
    // The dissent itself stays, unattributed.
    expect(text).toContain("1 person disagreed.");
    expect(text).toContain("> MySQL is what the team knows.");
  });

  it("lists deciders and attributes dissent when names are on", () => {
    const text = renderAdr(full("ADR", { context: "C" }), { names: true, linkMode: "absolute", origin: ORIGIN });
    expect(text).toContain('deciders:\n  - "Ada Lovelace"\n  - "Linus Torvalds"');
    expect(text).toContain("> (Grace Hopper)");
  });
});

describe("links", () => {
  it("links decisions exported together relatively, and others to Commons", () => {
    const text = renderAdr(full("ADR", { context: "C" }), { names: false, linkMode: "relative", origin: ORIGIN, included: new Set(["c000000000000000000000003"]) });
    expect(text).toContain("- Supersedes: [0003. Use SQLite for now](./0003-use-sqlite-for-now.md)");
    expect(text).toContain(`- Depends on: [0004. Host on Vercel](${ORIGIN}/workspace/${W}/decisions/c000000000000000000000004)`);
  });

  it("names a private source only by its generic title", () => {
    const text = renderAdr(decision({ source: { title: "A private page", url: null } }), { names: true, linkMode: "relative", origin: ORIGIN });
    expect(text).toContain("- Source: A private page");
  });
});

describe("index", () => {
  it("lists each file with its number, title, status and date", () => {
    const text = renderAdrIndex([
      decision({ number: 12, question: "Use a | pipe", status: "PROPOSED", decidedAt: null }),
      decision({ number: 3, question: "Use SQLite", status: "SUPERSEDED", supersededBy: { id: "x", number: 7, question: "Which database do we run on?" } }),
    ]);
    expect(text).toContain("| [0003](./0003-use-sqlite.md) | Use SQLite | Superseded by 0007 | 2027-01-05 |");
    expect(text).toContain("| [0012](./0012-use-a-pipe.md) | Use a \\| pipe | Proposed | 2027-01-02 |");
    expect(text.indexOf("0003")).toBeLessThan(text.indexOf("0012"));
  });

  it("says so when nothing matched", () => {
    expect(renderAdrIndex([])).toContain("No decisions matched this export.");
  });
});

describe("Cmd-K numbers", () => {
  it("reads decision 7, D7 and D-7", () => {
    expect(parseDecisionNumber("decision 7")).toBe(7);
    expect(parseDecisionNumber("Decision #42")).toBe(42);
    expect(parseDecisionNumber("D7")).toBe(7);
    expect(parseDecisionNumber("d-7")).toBe(7);
    expect(parseDecisionNumber(" D12 ")).toBe(12);
  });

  it("ignores anything else", () => {
    expect(parseDecisionNumber("D0")).toBeNull();
    expect(parseDecisionNumber("database")).toBeNull();
    expect(parseDecisionNumber("COM-7")).toBeNull();
    expect(parseDecisionNumber("decisions")).toBeNull();
  });
});
