import { describe, expect, it } from "vitest";

import { SHRUG, type SlashPlace } from "@repo/validators/slash";

import { parseSlash, slashQuery, type SlashParse } from "./parse";

// Every command and its arguments, the "//" escape and the errors (real time
// FRD, FR-48 to FR-55; TDD test plan).
const NOW = new Date("2027-01-04T09:15:00Z");
const parse = (text: string, place: SlashPlace = "channel") => parseSlash(text, { place, now: NOW, timeZone: "Africa/Lagos" });
const action = (text: string, place: SlashPlace = "channel") => {
  const result = parse(text, place);
  if (result.kind !== "action") throw new Error(`Expected an action for ${text}, got ${JSON.stringify(result)}`);
  return result.action;
};
const errorOf = (result: SlashParse) => (result.kind === "error" ? result.message : null);

describe("what is a command", () => {
  it("leaves ordinary text alone and escapes //", () => {
    expect(parse("hello /decide")).toEqual({ kind: "none" });
    expect(parse("//decide is a command")).toEqual({ kind: "escape", text: "/decide is a command" });
    expect(parse("//")).toEqual({ kind: "escape", text: "/" });
  });

  it("reports the name still being typed, for the menu", () => {
    expect(parse("/")).toEqual({ kind: "typing", query: "" });
    expect(parse("/de")).toEqual({ kind: "typing", query: "de" });
    expect(slashQuery("/re")).toBe("re");
    expect(slashQuery("/remind me")).toBeNull();
    expect(slashQuery("//x")).toBeNull();
    expect(slashQuery("hi")).toBeNull();
  });

  it("refuses unknown commands and commands not offered here (FR-55)", () => {
    expect(errorOf(parse("/foo bar"))).toBe("No command named /foo. Type /help to see commands.");
    expect(errorOf(parse("/path/to/file is broken"))).toBe("No command named /path/to/file. Type /help to see commands.");
    expect(errorOf(parse("/topic Q1", "direct"))).toBe("/topic works in channels.");
    expect(errorOf(parse("/invite @ada", "discussion"))).toBe("/invite works in channels.");
    expect(errorOf(parse("/me waves", "discussion"))).toBe("/me works in channels and direct messages.");
  });

  it("reads command names in any case", () => {
    expect(action("/DECIDE Ship it?")).toEqual({ type: "decide", question: "Ship it?" });
  });
});

describe("/decide (FR-49)", () => {
  it("takes the question, or opens the form without one", () => {
    expect(action("/decide   Ship the beta on Friday?  ")).toEqual({ type: "decide", question: "Ship the beta on Friday?" });
    expect(action("/decide")).toEqual({ type: "decide", question: null });
    expect(action("/decide Ship it", "discussion")).toEqual({ type: "decide", question: "Ship it" });
    expect(errorOf(parse(`/decide ${"x".repeat(241)}`))).toBe("Keep the question under 240 characters.");
  });
});

describe("/poll (FR-50)", () => {
  it("splits the question and options on |", () => {
    expect(action("/poll Lunch? | Pizza | Salad |  Tacos ")).toEqual({ type: "poll", question: "Lunch?", options: ["Pizza", "Salad", "Tacos"], problem: null });
  });

  it("opens the dialog with a message when it cannot post as is", () => {
    expect(action("/poll Lunch? | Pizza")).toMatchObject({ problem: "Add at least two options, separated by |." });
    expect(action("/poll")).toMatchObject({ question: "", options: [], problem: "Write the question." });
    expect(action("/poll Lunch? | Pizza | pizza")).toMatchObject({ problem: "Each option must be different." });
  });
});

describe("/remind (FR-51)", () => {
  it("sets a personal reminder with the time and what", () => {
    expect(action("/remind me tomorrow at 9 review the deck")).toEqual({
      type: "remind", target: { kind: "me" }, at: new Date("2027-01-05T08:00:00Z"), what: "review the deck", unclear: null,
    });
    expect(action("/remind me in 20 minutes to stand up")).toMatchObject({ at: new Date("2027-01-04T09:35:00Z"), what: "stand up" });
  });

  it("reads a time at the end too", () => {
    expect(action("/remind me to call Ada at 3pm")).toMatchObject({ at: new Date("2027-01-04T14:00:00Z"), what: "call Ada" });
    expect(action("/remind me demo friday")).toMatchObject({ at: new Date("2027-01-08T08:00:00Z"), what: "demo" });
  });

  it("schedules a message to a channel", () => {
    expect(action("/remind #Design Friday at 3pm demo day")).toMatchObject({ target: { kind: "channel", name: "design" }, at: new Date("2027-01-08T14:00:00Z"), what: "demo day" });
  });

  it("keeps the text and opens the picker when the time is unclear", () => {
    expect(action("/remind me next-ish Friday call Ada")).toEqual({
      type: "remind", target: { kind: "me" }, at: null, what: "next-ish Friday call Ada", unclear: "next-ish Friday call Ada",
    });
  });

  it("explains what is missing", () => {
    expect(errorOf(parse("/remind"))).toBe("Say who, when and what: /remind me tomorrow at 9 review the deck");
    expect(errorOf(parse("/remind me"))).toBe("Say who, when and what: /remind me tomorrow at 9 review the deck");
    expect(errorOf(parse("/remind ada tomorrow lunch"))).toBe("Say who, when and what: /remind me tomorrow at 9 review the deck");
    expect(errorOf(parse("/remind me tomorrow"))).toBe("Say what to remind you about: /remind me tomorrow review the deck");
    expect(errorOf(parse("/remind #design tomorrow"))).toBe("Say what to post: /remind #design Friday at 3pm demo day");
    expect(errorOf(parse("/remind #bad!name tomorrow lunch"))).toBe("\"#bad!name\" isn't a channel name.");
  });
});

describe("text commands (FR-52)", () => {
  it("/shrug adds the shrug, alone or after text", () => {
    expect(action("/shrug")).toEqual({ type: "shrug", body: SHRUG });
    expect(action("/shrug no idea")).toEqual({ type: "shrug", body: `no idea ${SHRUG}` });
    expect(action("/shrug fine", "discussion")).toEqual({ type: "shrug", body: `fine ${SHRUG}` });
  });

  it("/me needs text", () => {
    expect(action("/me is reviewing the deck", "direct")).toEqual({ type: "me", text: "is reviewing the deck" });
    expect(errorOf(parse("/me"))).toBe("Say what you're doing: /me is reviewing the deck");
  });
});

describe("conversation commands (FR-53)", () => {
  it("/topic, /invite, /leave and /mute in channels", () => {
    expect(action("/topic Q1 planning")).toEqual({ type: "topic", topic: "Q1 planning" });
    expect(action("/invite @Ada, @sam @ada")).toEqual({ type: "invite", usernames: ["ada", "sam"] });
    expect(action("/leave")).toEqual({ type: "leave" });
    expect(action("/mute")).toEqual({ type: "mute" });
  });

  it("explains missing or wrong arguments", () => {
    expect(errorOf(parse("/topic"))).toBe("Write the topic: /topic Q1 planning");
    expect(errorOf(parse(`/topic ${"x".repeat(251)}`))).toBe("Keep the topic under 250 characters.");
    expect(errorOf(parse("/invite"))).toBe("Name who to add: /invite @ada @sam");
    expect(errorOf(parse("/invite ada"))).toBe("Name people with @, like /invite @ada @sam");
    expect(errorOf(parse("/leave now"))).toBe("/leave takes nothing after it.");
  });
});

describe("status commands and help (FR-54)", () => {
  it("/status with or without an emoji, and /status clear", () => {
    expect(action("/status 🌴 On leave", "direct")).toEqual({ type: "status", emoji: "🌴", text: "On leave" });
    expect(action("/status In a meeting")).toEqual({ type: "status", emoji: null, text: "In a meeting" });
    expect(action("/status clear")).toEqual({ type: "statusClear" });
    expect(errorOf(parse("/status 🌴"))).toBe("Write a status after the emoji: /status 🌴 On leave");
    expect(errorOf(parse("/status"))).toBe("Write a status: /status 🌴 On leave, or /status clear");
  });

  it("/away, /dnd and /help", () => {
    expect(action("/away", "discussion")).toEqual({ type: "away" });
    expect(action("/dnd 1h")).toEqual({ type: "dnd", until: new Date("2027-01-04T10:15:00Z") });
    expect(action("/dnd until 9")).toEqual({ type: "dnd", until: new Date("2027-01-05T08:00:00Z") });
    expect(action("/dnd off")).toEqual({ type: "dnd", until: null });
    expect(errorOf(parse("/dnd"))).toBe("Say how long: /dnd 1h, /dnd 30m or /dnd until 9");
    expect(errorOf(parse("/dnd forever"))).toBe("We couldn't read \"forever\". Try /dnd 1h, /dnd 30m or /dnd until 9.");
    expect(action("/help")).toEqual({ type: "help" });
  });
});
