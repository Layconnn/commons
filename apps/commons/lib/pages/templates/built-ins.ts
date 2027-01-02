import type { BuiltInTemplateKey } from "@repo/validators/page-template";

import type { PageJson } from "../schema/json";
import { bold, bullets, callout, decisionToRecord, divider, doc, heading, me, paragraph, todos } from "./blocks";

// The six built-in templates (knowledge FRD, FR-23; FR-64 for Meeting notes).
// Content is instructive text the member writes over; each template that
// leads to choices ends with a "Decision to record" block, so the page turns
// into proposals (FR-30, FR-65).

export type BuiltInTemplate = {
  key: BuiltInTemplateKey;
  name: string;
  description: string;
  icon: string;
  // The new page's title; "{{date}}" and "{{me}}" are filled in.
  title: string;
  content: () => PageJson;
};

const proposal: BuiltInTemplate = {
  key: "proposal",
  name: "Proposal",
  description: "Make the case for a change, weigh the options and name the decisions it asks for.",
  icon: "📝",
  title: "Proposal",
  content: () => doc(
    callout("💡", bold("Author: "), me(), " · ", bold("Status: "), "Draft · ", bold("Date: "), "{{date}}"),
    heading(2, "Summary"),
    paragraph("In two or three sentences: what you propose, and why now."),
    heading(2, "Context"),
    paragraph("What is true today, who it affects, and what happens if nothing changes."),
    heading(2, "Options considered"),
    bullets(
      [bold("Option A: "), "what it is, what it costs, what it risks."],
      [bold("Option B: "), "what it is, what it costs, what it risks."],
      [bold("Do nothing: "), "what we keep and what we give up."],
    ),
    heading(2, "Recommendation"),
    paragraph("The option you recommend and the reasons that decide it."),
    heading(2, "Risks and open questions"),
    bullets(["What could go wrong, and how we would notice."], ["What we still need to find out."]),
    heading(2, "Decisions this proposal asks for"),
    decisionToRecord("We will "),
  ),
};

// FR-64: the date in the title, Attendees (mentions), Agenda, Notes,
// Decisions with a Decision to record block, and Action items with an empty to-do.
const meetingNotes: BuiltInTemplate = {
  key: "meeting-notes",
  name: "Meeting notes",
  description: "Attendees, agenda and notes, with decision lines and action items that become proposals and follow-ups.",
  icon: "🗓️",
  title: "Meeting notes {{date}}",
  content: () => doc(
    heading(2, "Attendees"),
    paragraph(me(), " "),
    heading(2, "Agenda"),
    bullets(["Topic"]),
    heading(2, "Notes"),
    paragraph(),
    heading(2, "Decisions"),
    decisionToRecord(),
    heading(2, "Action items"),
    todos([]),
  ),
};

const projectSpec: BuiltInTemplate = {
  key: "project-spec",
  name: "Project spec",
  description: "Goals, scope, requirements, design and milestones for a piece of work.",
  icon: "📐",
  title: "Project spec",
  content: () => doc(
    callout("📌", bold("Owner: "), me(), " · ", bold("Status: "), "Draft · ", bold("Last updated: "), "{{date}}"),
    heading(2, "Overview"),
    paragraph("What we are building and for whom, in one paragraph."),
    heading(2, "Goals"),
    bullets(["The outcome that tells us this worked."]),
    heading(2, "Non-goals"),
    bullets(["What this project deliberately leaves out."]),
    heading(2, "Requirements"),
    bullets(["Must have: "], ["Should have: "], ["Could have: "]),
    heading(2, "Design"),
    paragraph("How it works: the approach, the main parts and the trade-offs."),
    heading(2, "Milestones"),
    todos(["First milestone"], ["Launch"]),
    heading(2, "Open questions"),
    bullets(["What we still need to decide or learn."]),
    divider(),
    heading(2, "Decisions"),
    decisionToRecord(),
  ),
};

const retrospective: BuiltInTemplate = {
  key: "retrospective",
  name: "Retrospective",
  description: "What went well, what to improve, and what the team will try next.",
  icon: "🔁",
  title: "Retrospective {{date}}",
  content: () => doc(
    paragraph(bold("Facilitator: "), me(), " · ", bold("Period: "), "until {{date}}"),
    heading(2, "What went well"),
    bullets([""]),
    heading(2, "What could be better"),
    bullets([""]),
    heading(2, "What we will try"),
    todos([]),
    heading(2, "Decisions"),
    decisionToRecord(),
  ),
};

const oneOnOne: BuiltInTemplate = {
  key: "one-on-one",
  name: "One-on-one",
  description: "A shared agenda for a one-on-one, with feedback and follow-ups.",
  icon: "🤝",
  title: "One-on-one {{date}}",
  content: () => doc(
    paragraph(bold("With: "), me(), " and "),
    heading(2, "Their topics"),
    bullets([""]),
    heading(2, "My topics"),
    bullets([""]),
    heading(2, "Feedback"),
    paragraph(),
    heading(2, "Action items"),
    todos([]),
  ),
};

const weeklyUpdate: BuiltInTemplate = {
  key: "weekly-update",
  name: "Weekly update",
  description: "Highlights, progress, risks and next steps for the week.",
  icon: "📣",
  title: "Weekly update {{date}}",
  content: () => doc(
    paragraph(bold("From: "), me(), " · ", bold("Week ending: "), "{{date}}"),
    heading(2, "Highlights"),
    bullets([""]),
    heading(2, "Progress"),
    bullets([""]),
    heading(2, "Risks and blockers"),
    bullets([""]),
    heading(2, "Next week"),
    todos([]),
    heading(2, "Decisions made"),
    paragraph("Link decisions recorded this week; type [[ to find one."),
  ),
};

export const BUILT_IN_TEMPLATE_LIST: readonly BuiltInTemplate[] = [proposal, meetingNotes, projectSpec, retrospective, oneOnOne, weeklyUpdate];

const BY_KEY = new Map<string, BuiltInTemplate>(BUILT_IN_TEMPLATE_LIST.map((template) => [template.key, template]));

export function builtInTemplate(key: string): BuiltInTemplate | null {
  return BY_KEY.get(key) ?? null;
}

// The chips on an empty page (FR-26, F1): up to three, then "More templates…".
export const CHIP_TEMPLATES: readonly BuiltInTemplateKey[] = ["proposal", "meeting-notes", "project-spec"];
