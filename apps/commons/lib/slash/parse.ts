import { POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, POLL_QUESTION_MAX } from "@repo/validators/poll";
import { STATUS_TEXT_MAX } from "@repo/validators/presence";
import { REMINDER_NOTE_MAX } from "@repo/validators/scheduling";
import { CHANNEL_ADD_MAX, CHANNEL_TOPIC_MAX, normalizeChannelName, CHANNEL_NAME_PATTERN } from "@repo/validators/conversation";
import { SHRUG, type SlashPlace } from "@repo/validators/slash";

import { findCommand, notHereText, type SlashCommand } from "./registry";
import { parseDndUntil, parseWhen } from "./when";

// Parsing a composer's text into a slash command (real time FRD, F13,
// FR-48 to FR-55). Pure: the composer's SlashMenu runs the result through
// the routers that own each action.

export type RemindTarget = { kind: "me" } | { kind: "channel"; name: string };

export type SlashAction =
  // No question: the dialog opens to write one (FR-49).
  | { type: "decide"; question: string | null }
  // The poll dialog opens prefilled (FR-50); `problem` says why it cannot post as is.
  | { type: "poll"; question: string; options: string[]; problem: string | null }
  // `at` null: the time was unclear and the picker opens with the text kept (FR-51).
  | { type: "remind"; target: RemindTarget; at: Date | null; what: string; unclear: string | null }
  | { type: "shrug"; body: string }
  | { type: "me"; text: string }
  | { type: "topic"; topic: string }
  | { type: "invite"; usernames: string[] }
  | { type: "leave" }
  | { type: "mute" }
  | { type: "status"; emoji: string | null; text: string }
  | { type: "statusClear" }
  | { type: "away" }
  // `until` null ends do not disturb.
  | { type: "dnd"; until: Date | null }
  | { type: "help" };

export type SlashParse =
  // Not a command: the composer sends as usual.
  | { kind: "none" }
  // "//text" sends as "/text" (FR-55).
  | { kind: "escape"; text: string }
  // Still typing the name ("/de"): the menu filters by it.
  | { kind: "typing"; query: string }
  | { kind: "action"; command: SlashCommand; action: SlashAction }
  // Nothing runs, the text stays, and the message explains (FR-55).
  | { kind: "error"; message: string };

export type ParseContext = { place: SlashPlace; now: Date; timeZone: string };

export const unknownCommandText = (name: string) => `No command named /${name}. Type /help to see commands.`;
export const unclearTimeText = (text: string) => `We couldn't read "${text}". Pick a time.`;

const error = (message: string): SlashParse => ({ kind: "error", message });

// Whether the text is a command at all, before it is complete.
export function slashQuery(text: string): string | null {
  if (!text.startsWith("/") || text.startsWith("//")) return null;
  const match = /^\/(\S*)$/.exec(text);
  return match ? match[1]! : null;
}

export function parseSlash(text: string, context: ParseContext): SlashParse {
  if (!text.startsWith("/")) return { kind: "none" };
  if (text.startsWith("//")) return { kind: "escape", text: text.slice(1) };
  const match = /^\/(\S*)(?:\s+([\s\S]*))?$/.exec(text);
  if (!match) return { kind: "none" };
  const name = match[1]!;
  const rest = (match[2] ?? "").trim();
  // "/" alone, or a name with nothing after it that is not complete yet.
  if (!name) return { kind: "typing", query: "" };
  const command = findCommand(name);
  if (!command) {
    if (match[2] === undefined && /^[a-z]*$/i.test(name)) return { kind: "typing", query: name };
    return error(unknownCommandText(name));
  }
  if (!command.places.includes(context.place)) return error(notHereText(command));
  const action = parseArguments(command, rest, context);
  return typeof action === "string" ? error(action) : { kind: "action", command, action };
}

// The command's arguments, or the message explaining what is missing.
function parseArguments(command: SlashCommand, rest: string, context: ParseContext): SlashAction | string {
  switch (command.name) {
    case "decide":
      if (rest.length > 240) return "Keep the question under 240 characters.";
      return { type: "decide", question: rest || null };
    case "poll":
      return parsePoll(rest);
    case "remind":
      return parseRemind(rest, context);
    case "shrug":
      return { type: "shrug", body: rest ? `${rest} ${SHRUG}` : SHRUG };
    case "me":
      return rest ? { type: "me", text: rest } : "Say what you're doing: /me is reviewing the deck";
    case "topic":
      if (!rest) return "Write the topic: /topic Q1 planning";
      if (rest.length > CHANNEL_TOPIC_MAX) return `Keep the topic under ${CHANNEL_TOPIC_MAX} characters.`;
      return { type: "topic", topic: rest };
    case "invite": {
      const words = rest.split(/[\s,]+/).filter(Boolean);
      if (!words.length) return "Name who to add: /invite @ada @sam";
      const usernames = words.map((word) => /^@([A-Za-z0-9_]{1,30})$/.exec(word)?.[1]?.toLowerCase() ?? null);
      if (usernames.some((username) => !username)) return "Name people with @, like /invite @ada @sam";
      const unique = [...new Set(usernames as string[])];
      if (unique.length > CHANNEL_ADD_MAX) return `Add up to ${CHANNEL_ADD_MAX} people at once.`;
      return { type: "invite", usernames: unique };
    }
    case "leave":
      return rest ? "/leave takes nothing after it." : { type: "leave" };
    case "mute":
      return rest ? "/mute takes nothing after it." : { type: "mute" };
    case "away":
      return rest ? "/away takes nothing after it." : { type: "away" };
    case "help":
      return { type: "help" };
    case "status":
      return parseStatus(rest);
    case "dnd": {
      if (!rest) return "Say how long: /dnd 1h, /dnd 30m or /dnd until 9";
      if (/^(off|end|stop)$/i.test(rest)) return { type: "dnd", until: null };
      const until = parseDndUntil(rest, context.now, context.timeZone);
      return until ? { type: "dnd", until } : `We couldn't read "${rest}". Try /dnd 1h, /dnd 30m or /dnd until 9.`;
    }
  }
}

function parsePoll(rest: string): SlashAction {
  const parts = rest ? rest.split("|").map((part) => part.trim()) : [];
  const question = (parts[0] ?? "").slice(0, POLL_QUESTION_MAX);
  const options = parts.slice(1).filter(Boolean).slice(0, POLL_OPTIONS_MAX).map((option) => option.slice(0, POLL_OPTION_MAX));
  let problem: string | null = null;
  if (!question) problem = "Write the question.";
  else if (options.length < POLL_OPTIONS_MIN) problem = "Add at least two options, separated by |.";
  else if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) problem = "Each option must be different.";
  return { type: "poll", question, options, problem };
}

function parseRemind(rest: string, { now, timeZone }: ParseContext): SlashAction | string {
  const howTo = "Say who, when and what: /remind me tomorrow at 9 review the deck";
  const target = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rest);
  if (!target) return howTo;
  const who = target[1]!;
  let destination: RemindTarget;
  if (who.toLowerCase() === "me") destination = { kind: "me" };
  else if (who.startsWith("#")) {
    const name = normalizeChannelName(who);
    if (!CHANNEL_NAME_PATTERN.test(name)) return `"${who}" isn't a channel name.`;
    destination = { kind: "channel", name };
  } else return howTo;
  const body = (target[2] ?? "").trim();
  if (!body) return howTo;

  // "<when> <what>", or "<what> <when>" ("to call Ada at 3pm").
  const leading = parseWhen(body, now, timeZone);
  let at: Date | null = null;
  let what = body;
  if (leading) {
    at = leading.at;
    what = body.slice(leading.length).trim();
  } else {
    const trailing = trailingWhen(body, now, timeZone);
    if (trailing) { at = trailing.at; what = trailing.what; }
  }
  what = what.replace(/^to\s+/i, "").trim();
  if (at && !what) return destination.kind === "me" ? "Say what to remind you about: /remind me tomorrow review the deck" : `Say what to post: /remind #${destination.name} Friday at 3pm demo day`;
  const limit = destination.kind === "me" ? REMINDER_NOTE_MAX : 4000;
  if (what.length > limit) return `Keep it under ${limit.toLocaleString("en-US")} characters.`;
  return { type: "remind", target: destination, at, what, unclear: at ? null : body };
}

// A time that ends the text ("call Ada at 3pm", "demo friday"), taking the
// longest one that reads to the end.
function trailingWhen(body: string, now: Date, timeZone: string): { at: Date; what: string } | null {
  const starts = [...body.matchAll(/\S+/g)].map((match) => match.index ?? 0).slice(1);
  for (const start of starts) {
    const tail = body.slice(start);
    const when = parseWhen(tail, now, timeZone);
    if (when && when.length === tail.trimEnd().length) return { at: when.at, what: body.slice(0, start).trim() };
  }
  return null;
}

function parseStatus(rest: string): SlashAction | string {
  if (!rest) return "Write a status: /status 🌴 On leave, or /status clear";
  if (/^clear$/i.test(rest)) return { type: "statusClear" };
  const [first = "", ...others] = rest.split(/\s+/);
  // An emoji has no letters or digits (the validator's own check).
  const emoji = first && !/[\p{L}\p{N}]/u.test(first) && first.length <= 16 ? first : null;
  const text = (emoji ? others.join(" ") : rest).trim();
  if (!text) return "Write a status after the emoji: /status 🌴 On leave";
  if (text.length > STATUS_TEXT_MAX) return `Keep your status under ${STATUS_TEXT_MAX} characters.`;
  return { type: "status", emoji, text };
}
