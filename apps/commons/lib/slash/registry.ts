import type { SlashCommandName, SlashPlace } from "@repo/validators/slash";

// Every slash command (real time FRD, F13, FR-48 to FR-54): what the menu and
// /help show, and where each one is offered. Conversation commands work in
// channels only (FR-53); /me needs a message, so not in discussions.

export type SlashCommand = {
  name: SlashCommandName;
  // The arguments as the menu shows them, "" for none.
  args: string;
  description: string;
  examples: string[];
  places: readonly SlashPlace[];
  group: "Decide and ask" | "Reminders" | "Messages" | "Channel" | "You";
};

const EVERYWHERE = ["channel", "direct", "discussion"] as const;
const MESSAGES = ["channel", "direct"] as const;
const CHANNELS = ["channel"] as const;

export const SLASH_REGISTRY: readonly SlashCommand[] = [
  { name: "decide", args: "<question>", description: "Propose a decision from here", examples: ["/decide Ship the beta on Friday?"], places: EVERYWHERE, group: "Decide and ask" },
  { name: "poll", args: "Question | Option | Option", description: "Ask the team with a poll", examples: ["/poll Lunch? | Pizza | Salad | Tacos"], places: EVERYWHERE, group: "Decide and ask" },
  { name: "remind", args: "me|#channel <when> <what>", description: "Set a reminder, or remind a channel", examples: ["/remind me tomorrow at 9 review the deck", "/remind me in 20 minutes stand up", "/remind #design Friday at 3pm demo day"], places: EVERYWHERE, group: "Reminders" },
  { name: "shrug", args: "[text]", description: "Add ¯\\_(ツ)_/¯ to your message", examples: ["/shrug no idea"], places: EVERYWHERE, group: "Messages" },
  { name: "me", args: "<text>", description: "Post an action, like \"Ada is reviewing\"", examples: ["/me is reviewing the deck"], places: MESSAGES, group: "Messages" },
  { name: "topic", args: "<text>", description: "Set the channel topic", examples: ["/topic Q1 planning"], places: CHANNELS, group: "Channel" },
  { name: "invite", args: "@name @name", description: "Add people to this channel", examples: ["/invite @ada @sam"], places: CHANNELS, group: "Channel" },
  { name: "leave", args: "", description: "Leave this channel", examples: ["/leave"], places: CHANNELS, group: "Channel" },
  { name: "mute", args: "", description: "Mute or unmute this channel", examples: ["/mute"], places: CHANNELS, group: "Channel" },
  { name: "status", args: "[emoji] <text> | clear", description: "Set or clear your status (clears today)", examples: ["/status 🌴 On leave", "/status clear"], places: EVERYWHERE, group: "You" },
  { name: "away", args: "", description: "Set yourself away, or back", examples: ["/away"], places: EVERYWHERE, group: "You" },
  { name: "dnd", args: "<duration> | off", description: "Pause notifications", examples: ["/dnd 1h", "/dnd 30m", "/dnd until 9", "/dnd off"], places: EVERYWHERE, group: "You" },
  { name: "help", args: "", description: "See every command", examples: ["/help"], places: EVERYWHERE, group: "You" },
];

export const SLASH_GROUPS = ["Decide and ask", "Reminders", "Messages", "Channel", "You"] as const;

export function findCommand(name: string): SlashCommand | null {
  return SLASH_REGISTRY.find((command) => command.name === name.toLowerCase()) ?? null;
}

export function commandsFor(place: SlashPlace): SlashCommand[] {
  return SLASH_REGISTRY.filter((command) => command.places.includes(place));
}

// The menu's options for what follows "/" (FR-48): commands here whose name
// starts with it, in registry order.
export function matchCommands(place: SlashPlace, query: string): SlashCommand[] {
  const prefix = query.toLowerCase();
  return commandsFor(place).filter((command) => command.name.startsWith(prefix));
}

// "/topic works in channels." (FRD, States and copy.)
export function notHereText(command: SlashCommand): string {
  const where = command.places.length === 1 ? "channels" : "channels and direct messages";
  return `/${command.name} works in ${where}.`;
}

export function usage(command: SlashCommand): string {
  return command.args ? `/${command.name} ${command.args}` : `/${command.name}`;
}
