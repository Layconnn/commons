import { describe, expect, it } from "vitest";

import { closesAtFor, decisionQuestion, pollConvertText, tallyPoll, votesLabel } from "./results";

// Poll results and conversion text (real time FRD, FR-37 and FR-39).
const options = [
  { id: "o1", position: 0, label: "Friday" },
  { id: "o2", position: 1, label: "Monday" },
  { id: "o3", position: 2, label: "Next week" },
];

describe("tallyPoll", () => {
  it("counts votes, shares of voters as whole percents, the viewer's choices and voters", () => {
    const labels = new Map([["ada", "Ada Lovelace"], ["sam", "Sam Okoro"], ["lin", "Lin Chen"]]);
    const result = tallyPoll({
      options, labels, viewerId: "sam", anonymous: false,
      votes: [{ optionId: "o1", userId: "ada" }, { optionId: "o1", userId: "sam" }, { optionId: "o2", userId: "lin" }],
    });
    expect(result.voterCount).toBe(3);
    expect(result.options.map((option) => [option.label, option.votes, option.percent, option.mine])).toEqual([
      ["Friday", 2, 67, true], ["Monday", 1, 33, false], ["Next week", 0, 0, false],
    ]);
    expect(result.options[0]!.voters.map((voter) => voter.label)).toEqual(["Ada Lovelace", "Sam Okoro"]);
  });

  it("never lists voters for an anonymous poll, but still marks the viewer's own vote", () => {
    const result = tallyPoll({ options, labels: new Map([["ada", "Ada"]]), viewerId: "ada", anonymous: true, votes: [{ optionId: "o2", userId: "ada" }] });
    expect(result.options.every((option) => option.voters.length === 0)).toBe(true);
    expect(result.options[1]!.mine).toBe(true);
  });

  it("shares in multiple choice are of voters, so they can sum past 100; erased votes still count", () => {
    const result = tallyPoll({
      options, labels: new Map(), viewerId: "x", anonymous: false,
      votes: [{ optionId: "o1", userId: "ada" }, { optionId: "o2", userId: "ada" }, { optionId: "o1", userId: null }],
    });
    expect(result.voterCount).toBe(2);
    expect(result.options.map((option) => option.percent)).toEqual([100, 50, 0]);
    expect(result.options[0]!.voters.map((voter) => voter.id)).toEqual(["ada"]);
  });

  it("no votes: zero percent everywhere", () => {
    expect(tallyPoll({ options, labels: new Map(), viewerId: "x", anonymous: false, votes: [] }).options.map((option) => option.percent)).toEqual([0, 0, 0]);
  });
});

describe("pollConvertText", () => {
  it("proposes the leading option and lists the others with their votes, most first", () => {
    expect(pollConvertText([{ label: "Friday", votes: 1, position: 0 }, { label: "Monday", votes: 4, position: 1 }, { label: "Later", votes: 2, position: 2 }])).toEqual({
      outcome: "Monday",
      alternatives: "- Later (2 votes)\n- Friday (1 vote)",
    });
  });

  it("says Tied for a tie", () => {
    expect(pollConvertText([{ label: "A", votes: 2, position: 0 }, { label: "B", votes: 2, position: 1 }, { label: "C", votes: 0, position: 2 }])).toEqual({ outcome: "Tied: A and B", alternatives: "- C (0 votes)" });
    expect(pollConvertText([{ label: "A", votes: 1, position: 0 }, { label: "B", votes: 1, position: 1 }, { label: "C", votes: 1, position: 2 }]).outcome).toBe("Tied: A, B and C");
  });

  it("leaves the outcome to the person when nobody voted", () => {
    expect(pollConvertText([{ label: "A", votes: 0, position: 0 }, { label: "B", votes: 0, position: 1 }])).toEqual({ outcome: "", alternatives: "- A (0 votes)\n- B (0 votes)" });
  });
});

describe("helpers", () => {
  it("fits a poll question to a decision question", () => {
    expect(decisionQuestion("  Ship   on Friday?  ")).toBe("Ship on Friday?");
    const long = decisionQuestion("x".repeat(300));
    expect(long).toHaveLength(240);
    expect(long.endsWith("…")).toBe(true);
  });

  it("turns closing presets into times", () => {
    const now = new Date("2027-01-01T09:00:00Z");
    expect(closesAtFor("none", "", now)).toBeNull();
    expect(closesAtFor("1h", "", now)?.toISOString()).toBe("2027-01-01T10:00:00.000Z");
    expect(closesAtFor("1w", "", now)?.toISOString()).toBe("2027-01-08T09:00:00.000Z");
    expect(closesAtFor("custom", "", now)).toBeNull();
    expect(closesAtFor("custom", "not a date", now)).toBeNull();
  });

  it("says vote or votes", () => {
    expect(votesLabel(1)).toBe("1 vote");
    expect(votesLabel(0)).toBe("0 votes");
  });
});
