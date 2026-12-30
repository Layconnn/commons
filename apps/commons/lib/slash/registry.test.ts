import { describe, expect, it } from "vitest";

import { SLASH_COMMANDS } from "@repo/validators/slash";

import { commandsFor, findCommand, matchCommands, notHereText, SLASH_GROUPS, SLASH_REGISTRY, usage } from "./registry";

// The command list (real time FRD, FR-48, FR-53, FR-54).
describe("slash registry", () => {
  it("lists every command once, each in a group with an example", () => {
    expect(SLASH_REGISTRY.map((command) => command.name).sort()).toEqual([...SLASH_COMMANDS].sort());
    for (const command of SLASH_REGISTRY) {
      expect(SLASH_GROUPS).toContain(command.group);
      expect(command.examples.length).toBeGreaterThan(0);
      expect(command.examples.every((example) => example.startsWith(`/${command.name}`))).toBe(true);
    }
  });

  it("offers conversation commands in channels only, and /me where there are messages", () => {
    const names = (place: "channel" | "direct" | "discussion") => commandsFor(place).map((command) => command.name);
    expect(names("channel")).toEqual([...SLASH_COMMANDS]);
    expect(names("direct")).not.toContain("topic");
    expect(names("direct")).not.toContain("invite");
    expect(names("direct")).not.toContain("leave");
    expect(names("direct")).not.toContain("mute");
    expect(names("direct")).toContain("me");
    expect(names("discussion")).not.toContain("me");
    expect(names("discussion")).toEqual(expect.arrayContaining(["decide", "poll", "remind", "shrug", "status", "away", "dnd", "help"]));
  });

  it("filters by prefix, in order, and finds commands in any case", () => {
    expect(matchCommands("channel", "").length).toBe(SLASH_COMMANDS.length);
    expect(matchCommands("channel", "d").map((command) => command.name)).toEqual(["decide", "dnd"]);
    expect(matchCommands("channel", "M").map((command) => command.name)).toEqual(["me", "mute"]);
    expect(matchCommands("direct", "t")).toEqual([]);
    expect(findCommand("HELP")?.name).toBe("help");
    expect(findCommand("nope")).toBeNull();
  });

  it("writes usage and not-here copy", () => {
    expect(usage(findCommand("topic")!)).toBe("/topic <text>");
    expect(usage(findCommand("leave")!)).toBe("/leave");
    expect(notHereText(findCommand("topic")!)).toBe("/topic works in channels.");
  });
});
