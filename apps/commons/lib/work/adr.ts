import { CONFIDENCE_LABELS, DECISION_TYPE_LABELS, REVERSIBILITY_LABELS, type DecisionConfidence, type DecisionReversibility, type DecisionType, type OptionsMatrix } from "@repo/validators/decision";
import type { GitHubLinkStateValue } from "@repo/validators/github";
import type { TaskStatusValue } from "@repo/validators/task";

import { optionTotal } from "../options-matrix";
import { LINK_STATE_LABELS, STATUS_LABELS } from "./labels";

// Architecture decision records (work FRD, F16, FR-71 to FR-75; TDD, ADR
// export). Pure and server-safe: the service loads an AdrDecision and these
// functions turn it into Markdown, so one decision, the zip and the files
// published to GitHub read the same. What a file names follows FR-74 and
// NFR-14: private sources arrive here already as their generic title, and
// people's names appear only when options.names is on.

export type AdrRef = { id: string; number: number; question: string };

export type AdrDecision = {
  id: string;
  workspaceId: string;
  number: number;
  question: string;
  outcome: string | null;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  type: DecisionType;
  createdAt: Date;
  decidedAt: Date | null;
  supersededAt: Date | null;
  rationale: string | null;
  alternatives: string | null;
  followUp: string | null;
  templateFields: Record<string, string> | null;
  matrix: OptionsMatrix | null;
  confidence: DecisionConfidence | null;
  reversibility: DecisionReversibility | null;
  assumptions: { text: string; state: "HOLDING" | "FAILED"; note: string | null }[];
  dissents: { authorLabel: string; body: string }[];
  // The owner and the approving reviewers, by label (shown only with names on).
  deciders: string[];
  // A discussion links to Commons; a page or conversation never names a private one.
  source: { title: string; url: string | null } | null;
  supersedes: AdrRef | null;
  supersededBy: AdrRef | null;
  links: { label: string; ref: AdrRef }[];
  tasks: { key: string; title: string; status: TaskStatusValue }[];
  pulls: { label: string; title: string | null; url: string; state: GitHubLinkStateValue }[];
};

export type AdrRenderOptions = {
  names: boolean;
  // "relative": files exported together link to each other as ./NNNN-slug.md.
  linkMode: "relative" | "absolute";
  // The Commons origin for record links, such as https://commons.example.
  origin: string;
  // Decisions in the same export (relative links only reach these).
  included?: ReadonlySet<string>;
};

export const ADR_STATUS_LABELS = { PROPOSED: "Proposed", DECIDED: "Accepted", SUPERSEDED: "Superseded" } as const;

const SLUG_MAX = 60;

// "0007": four digits, more when the number needs them (FR-72).
export function formatAdrNumber(number: number): string {
  return String(number).padStart(4, "0");
}

// ASCII words of the question, lower case, joined by hyphens, up to 60
// characters and cut at a hyphen when one is near (FR-72).
export function adrSlug(question: string): string {
  const words = question.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!words) return "decision";
  if (words.length <= SLUG_MAX) return words;
  const cut = words.slice(0, SLUG_MAX);
  const hyphen = cut.lastIndexOf("-");
  return (hyphen >= SLUG_MAX / 2 ? cut.slice(0, hyphen) : cut).replace(/-+$/, "");
}

export function adrFileName(number: number, question: string): string {
  return `${formatAdrNumber(number)}-${adrSlug(question)}.md`;
}

// A YAML double-quoted scalar on one line: backslashes and quotes escaped,
// line breaks and other control characters removed (FR-74).
export function yamlString(value: string): string {
  const flat = value.replace(/\r\n|\r|\n|\u2028|\u2029/g, " ").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return `"${flat.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

const day = (value: Date) => value.toISOString().slice(0, 10);
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
// Text inside a Markdown table cell.
const cell = (value: string) => oneLine(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
// Text inside a link's label.
const label = (value: string) => oneLine(value).replace(/([[\]\\])/g, "\\$1");
const present = (value: string | null | undefined): value is string => Boolean(value?.trim());

export function adrRecordUrl(origin: string, decision: { workspaceId: string; id: string }): string {
  return `${origin.replace(/\/+$/, "")}/workspace/${decision.workspaceId}/decisions/${decision.id}`;
}

// The status line in the front matter: Proposed, Accepted or "Superseded by 0012".
export function adrStatus(decision: Pick<AdrDecision, "status" | "supersededBy">): string {
  if (decision.status === "SUPERSEDED") return decision.supersededBy ? `Superseded by ${formatAdrNumber(decision.supersededBy.number)}` : ADR_STATUS_LABELS.SUPERSEDED;
  return ADR_STATUS_LABELS[decision.status];
}

export function adrDate(decision: Pick<AdrDecision, "decidedAt" | "createdAt">): string {
  return day(decision.decidedAt ?? decision.createdAt);
}

function refLink(ref: AdrRef, decision: Pick<AdrDecision, "workspaceId">, options: AdrRenderOptions): string {
  const text = `${formatAdrNumber(ref.number)}. ${label(ref.question)}`;
  const relative = options.linkMode === "relative" && (!options.included || options.included.has(ref.id));
  const href = relative ? `./${adrFileName(ref.number, ref.question)}` : adrRecordUrl(options.origin, { workspaceId: decision.workspaceId, id: ref.id });
  return `[${text}](${href})`;
}

// Labelled parts of a section, or the one part alone.
function parts(entries: Array<[string, string | null | undefined]>): string | null {
  const filled = entries.filter((entry): entry is [string, string] => present(entry[1]));
  if (!filled.length) return null;
  if (filled.length === 1) return filled[0]![1].trim();
  return filled.map(([heading, text]) => `**${heading}**\n\n${text.trim()}`).join("\n\n");
}

// Context, Decision detail and Consequences per type (FR-74).
function typeSections(decision: AdrDecision): { context: string | null; detail: string | null; consequences: string | null } {
  const field = (key: string) => decision.templateFields?.[key] ?? null;
  const sourceLine = decision.source ? `Raised in ${oneLine(decision.source.title)}.` : null;
  switch (decision.type) {
    case "ADR":
      return { context: field("context"), detail: null, consequences: field("consequences") };
    case "RFC":
      return {
        context: parts([["Summary", field("summary")], ["Motivation", field("motivation")]]),
        detail: parts([["Proposal", field("proposal")], ["Open questions", field("openQuestions")]]),
        consequences: field("drawbacks"),
      };
    case "PRODUCT":
      return { context: parts([["Problem", field("problem")], ["The bet", field("bet")]]), detail: null, consequences: parts([["How we'll know it worked", field("successMetric")]]) };
    case "POLICY":
      return { context: parts([["Who and what it covers", field("scope")], ["The rule", field("rule")]]), detail: null, consequences: parts([["Exceptions", field("exceptions")]]) };
    case "INCIDENT":
      return { context: parts([["Impact", field("impact")], ["Cause", field("cause")]]), detail: null, consequences: parts([["Fix", field("fix")], ["Prevention", field("prevention")]]) };
    case "GENERAL":
    default:
      return { context: [sourceLine, decision.rationale?.trim() || null].filter(Boolean).join("\n\n") || null, detail: null, consequences: parts([["Follow-up", decision.followUp]]) };
  }
}

function matrixTable(matrix: OptionsMatrix): string {
  const header = ["Option", ...matrix.criteria.map((criterion) => `${cell(criterion.label)} (×${criterion.weight})`), "Total"];
  const rows = matrix.options.map((option) => {
    const chosen = option.id === matrix.chosenOptionId;
    return [
      chosen ? `**${cell(option.label)}** (chosen)` : cell(option.label),
      ...matrix.criteria.map((criterion) => String(option.scores[criterion.id] ?? "")),
      String(optionTotal(matrix, option.scores)),
    ];
  });
  return [header, header.map(() => "---"), ...rows].map((row) => `| ${row.join(" | ")} |`).join("\n");
}

const section = (heading: string, body: string | null) => (present(body) ? `## ${heading}\n\n${body.trim()}` : null);

// One decision as an ADR (FR-74): front matter, then sections in order,
// empty ones left out.
export function renderAdr(decision: AdrDecision, options: AdrRenderOptions): string {
  const front = [
    "---",
    `number: ${decision.number}`,
    `title: ${yamlString(decision.question)}`,
    `status: ${yamlString(adrStatus(decision))}`,
    `date: ${adrDate(decision)}`,
    `type: ${yamlString(DECISION_TYPE_LABELS[decision.type])}`,
    ...(options.names && decision.deciders.length ? ["deciders:", ...decision.deciders.map((name) => `  - ${yamlString(name)}`)] : []),
    `commons: ${yamlString(adrRecordUrl(options.origin, decision))}`,
    "---",
  ].join("\n");

  const { context, detail, consequences } = typeSections(decision);

  const status = decision.status === "SUPERSEDED"
    ? `Superseded${decision.supersededBy ? ` by ${refLink(decision.supersededBy, decision, options)}` : ""}${decision.supersededAt ? ` on ${day(decision.supersededAt)}` : ""}.`
    : decision.status === "DECIDED"
      ? `Accepted${decision.decidedAt ? ` on ${day(decision.decidedAt)}` : ""}.`
      : "Proposed.";

  const decisionBody = [decision.outcome?.trim() || null, detail].filter(Boolean).join("\n\n") || null;

  const alternatives = [decision.alternatives?.trim() || null, decision.matrix ? matrixTable(decision.matrix) : null].filter(Boolean).join("\n\n") || null;

  const confidence = [decision.confidence ? `${CONFIDENCE_LABELS[decision.confidence]}.` : null, decision.reversibility ? `${REVERSIBILITY_LABELS[decision.reversibility]}.` : null].filter(Boolean).join(" ") || null;

  const assumptions = decision.assumptions.length
    ? decision.assumptions.map((item) => `- ${item.state === "FAILED" ? "Failed" : "Holding"}: ${oneLine(item.text)}${item.state === "FAILED" && present(item.note) ? ` (${oneLine(item.note)})` : ""}`).join("\n")
    : null;

  const dissent = decision.dissents.length
    ? [
      `${decision.dissents.length} ${decision.dissents.length === 1 ? "person disagreed" : "people disagreed"}.`,
      ...decision.dissents.map((item) => {
        const quoted = item.body.trim().split(/\r?\n/).map((line) => `> ${line}`.trimEnd()).join("\n");
        return options.names ? `${quoted}\n>\n> (${oneLine(item.authorLabel)})` : quoted;
      }),
    ].join("\n\n")
    : null;

  const delivery = [
    ...decision.tasks.map((task) => `- ${task.key} ${oneLine(task.title)} (${STATUS_LABELS[task.status]})`),
    ...decision.pulls.map((pull) => `- [${label(pull.label)}](${pull.url})${present(pull.title) ? ` ${oneLine(pull.title)}` : ""} (${LINK_STATE_LABELS[pull.state]})`),
  ].join("\n") || null;

  const links = [
    decision.source ? `- Source: ${decision.source.url ? `[${label(decision.source.title)}](${decision.source.url})` : oneLine(decision.source.title)}` : null,
    decision.supersedes ? `- Supersedes: ${refLink(decision.supersedes, decision, options)}` : null,
    decision.supersededBy ? `- Superseded by: ${refLink(decision.supersededBy, decision, options)}` : null,
    ...decision.links.map((link) => `- ${link.label}: ${refLink(link.ref, decision, options)}`),
  ].filter(Boolean).join("\n") || null;

  const body = [
    `# ${decision.number}. ${oneLine(decision.question)}`,
    section("Status", status),
    section("Context", context),
    section("Decision", decisionBody),
    section("Consequences", consequences),
    section("Alternatives considered", alternatives),
    section("Confidence and reversibility", confidence),
    section("Assumptions", assumptions),
    section("Dissent", dissent),
    section("Delivery", delivery),
    section("Links", links),
  ].filter(Boolean).join("\n\n");

  return `${front}\n\n${body}\n`;
}

export type AdrIndexEntry = Pick<AdrDecision, "number" | "question" | "status" | "supersededBy" | "decidedAt" | "createdAt">;

// adr/README.md (FR-73): number, title, status and date, linking each file.
export function renderAdrIndex(decisions: AdrIndexEntry[]): string {
  const rows = [...decisions].sort((a, b) => a.number - b.number).map((decision) => {
    const file = adrFileName(decision.number, decision.question);
    return `| [${formatAdrNumber(decision.number)}](./${file}) | ${cell(decision.question)} | ${adrStatus(decision)} | ${adrDate(decision)} |`;
  });
  return [
    "# Architecture decision records",
    "",
    "Exported from Commons. Each file is one decision, numbered as in Commons.",
    "",
    ...(rows.length ? ["| Number | Title | Status | Date |", "| --- | --- | --- | --- |", ...rows] : ["No decisions matched this export."]),
    "",
  ].join("\n");
}

// "decision 7", "decision #7", "D7" or "d-7" in Cmd-K (FR-71), or null.
export function parseDecisionNumber(query: string): number | null {
  const match = /^\s*(?:decision\s*#?\s*|d-?)(\d{1,7})\s*$/i.exec(query);
  if (!match) return null;
  const number = Number(match[1]);
  return number >= 1 ? number : null;
}
