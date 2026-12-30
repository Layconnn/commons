import type { PollOptionView } from "@repo/validators/poll";

// Poll results and conversion text (real time FRD, FR-37 and FR-39), shared by
// the poll service and the poll card so both count the same way.

export type TallyOption = { id: string; position: number; label: string };
export type TallyVote = { optionId: string; userId: string | null };

// Counts per option, each option's share of voters as a whole percent, the
// viewer's own choices, and voters per option. Anonymous polls never list
// voters, for anyone (FR-37); the viewer still sees which options are theirs.
export function tallyPoll(input: {
  options: TallyOption[];
  votes: TallyVote[];
  viewerId: string;
  anonymous: boolean;
  labels: Map<string, string>;
}): { voterCount: number; options: PollOptionView[] } {
  // An erased voter (userId null) keeps their votes in the counts; each such
  // vote counts as one voter, since nobody can tell them apart any more.
  const voters = new Set<string>();
  let erased = 0;
  for (const vote of input.votes) {
    if (vote.userId) voters.add(vote.userId);
    else erased += 1;
  }
  const voterCount = voters.size + erased;
  const options = [...input.options].sort((a, b) => a.position - b.position).map((option) => {
    const forOption = input.votes.filter((vote) => vote.optionId === option.id);
    const votes = forOption.length;
    return {
      id: option.id,
      position: option.position,
      label: option.label,
      votes,
      percent: voterCount ? Math.round((votes / voterCount) * 100) : 0,
      mine: forOption.some((vote) => vote.userId === input.viewerId),
      voters: input.anonymous
        ? []
        : forOption.flatMap((vote) => (vote.userId ? [{ id: vote.userId, label: input.labels.get(vote.userId) ?? "Former member" }] : [])),
    };
  });
  return { voterCount, options };
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function votesLabel(count: number): string {
  return `${count} ${count === 1 ? "vote" : "votes"}`;
}

// The decision a poll suggests (FR-39): the leading option as the outcome, or
// "Tied: A and B"; every other option with its votes as the alternatives.
// Without any votes there is no leader: the outcome is left for the person.
export function pollConvertText(options: Array<{ label: string; votes: number; position: number }>): { outcome: string; alternatives: string } {
  const sorted = [...options].sort((a, b) => a.position - b.position);
  const top = Math.max(0, ...sorted.map((option) => option.votes));
  const leaders = top > 0 ? sorted.filter((option) => option.votes === top) : [];
  const outcome = leaders.length === 1 ? leaders[0]!.label : leaders.length > 1 ? `Tied: ${joinNames(leaders.map((option) => option.label))}` : "";
  const others = sorted.filter((option) => !leaders.includes(option)).sort((a, b) => b.votes - a.votes || a.position - b.position);
  const alternatives = others.map((option) => `- ${option.label} (${votesLabel(option.votes)})`).join("\n");
  return { outcome, alternatives };
}

// The decision question is at most 240 characters; a poll question up to 300.
export const DECISION_QUESTION_MAX = 240;
export function decisionQuestion(question: string): string {
  const line = question.replace(/\s+/g, " ").trim();
  return line.length > DECISION_QUESTION_MAX ? `${line.slice(0, DECISION_QUESTION_MAX - 1).trimEnd()}…` : line;
}

// Closing time choices in the poll dialog (FRD, F10 step 1).
export const POLL_CLOSING_PRESETS = [
  { value: "none", label: "No closing time" },
  { value: "1h", label: "In 1 hour", ms: 60 * 60 * 1000 },
  { value: "1d", label: "In 1 day", ms: 24 * 60 * 60 * 1000 },
  { value: "3d", label: "In 3 days", ms: 3 * 24 * 60 * 60 * 1000 },
  { value: "1w", label: "In 1 week", ms: 7 * 24 * 60 * 60 * 1000 },
  { value: "custom", label: "Custom" },
] as const;

export type PollClosingPreset = (typeof POLL_CLOSING_PRESETS)[number]["value"];

export function closesAtFor(preset: PollClosingPreset, custom: string, now = new Date()): Date | null {
  if (preset === "none") return null;
  if (preset === "custom") {
    if (!custom) return null;
    const value = new Date(custom);
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const choice = POLL_CLOSING_PRESETS.find((item) => item.value === preset);
  return choice && "ms" in choice ? new Date(now.getTime() + choice.ms) : null;
}

// A datetime-local value ("2027-01-03T09:00") in the browser's time zone.
export function toLocalInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
