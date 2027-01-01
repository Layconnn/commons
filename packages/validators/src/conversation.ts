import { z } from "zod";

const id = z.string().cuid();

// Conversations (real time FRD, FR-1 to FR-15, FR-24, FR-25): channels
// (public or private), direct messages (one or two people) and group
// messages (3 to 9 people) on one model.

export const CONVERSATION_KINDS = ["PUBLIC_CHANNEL", "PRIVATE_CHANNEL", "DIRECT", "GROUP"] as const;
export type ConversationKind = (typeof CONVERSATION_KINDS)[number];
export const CHANNEL_KINDS = ["PUBLIC_CHANNEL", "PRIVATE_CHANNEL"] as const;

export const CONVERSATION_NOTIFY_LEVELS = ["ALL", "MENTIONS", "NOTHING"] as const;
export type ConversationNotifyLevel = (typeof CONVERSATION_NOTIFY_LEVELS)[number];

// "Who can create channels" (FR-9).
export const CHANNEL_CREATION_POLICIES = ["MEMBERS", "MANAGERS"] as const;
export type ChannelCreationPolicy = (typeof CHANNEL_CREATION_POLICIES)[number];

export const CHANNEL_NAME_MAX = 80;
export const CHANNEL_TOPIC_MAX = 250;
export const CHANNEL_DESCRIPTION_MAX = 1000;
// People added to a channel at once (FR-4).
export const CHANNEL_ADD_MAX = 50;
// Others in a group message, so 9 people with you (FR-12, FR-15).
export const GROUP_OTHERS_MAX = 8;
export const GENERAL_CHANNEL_NAME = "general";

export const isChannelKind = (kind: ConversationKind) => kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL";
export const isDirectKind = (kind: ConversationKind) => kind === "DIRECT" || kind === "GROUP";

// Typed text is lower-cased and spaces become hyphens (F1); a leading "#" is
// ignored, so "#Design Team" becomes "design-team".
export function normalizeChannelName(raw: string): string {
  return raw.trim().replace(/^#+/, "").trim().toLowerCase().replace(/\s+/g, "-");
}

export const CHANNEL_NAME_PATTERN = /^[a-z0-9_-]{1,80}$/;

export const channelNameSchema = z
  .string()
  .max(200)
  .transform(normalizeChannelName)
  .pipe(z.string().min(1, "Name the channel.").regex(CHANNEL_NAME_PATTERN, "Use up to 80 letters, numbers, hyphens and underscores."));

// The default level when a participant has not chosen one (FR-25).
export function defaultNotifyLevel(kind: ConversationKind): ConversationNotifyLevel {
  return isChannelKind(kind) ? "MENTIONS" : "ALL";
}

// ---------------------------------------------------------------------------
// channel router (FR-1 to FR-10)
// ---------------------------------------------------------------------------

const conversationRef = { workspaceId: id, conversationId: id };

export const createChannelInputSchema = z.object({
  workspaceId: id,
  name: channelNameSchema,
  description: z.string().trim().max(CHANNEL_DESCRIPTION_MAX).optional(),
  visibility: z.enum(["PUBLIC", "PRIVATE"]),
});

export const browseChannelsInputSchema = z.object({
  workspaceId: id,
  query: z.string().trim().max(CHANNEL_NAME_MAX).optional(),
  // Browse → Archived (FR-7).
  archived: z.boolean().default(false),
});

export const channelRefInputSchema = z.object(conversationRef);

export const addChannelMembersInputSchema = z.object({
  ...conversationRef,
  userIds: z.array(id).min(1).max(CHANNEL_ADD_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Each person can be added once." }),
});

export const removeChannelMemberInputSchema = z.object({
  ...conversationRef,
  userId: id,
});

export const channelMembersInputSchema = z.object(conversationRef);

// Participants change the topic and description; stewards rename (FR-6).
// An empty topic or description clears it.
export const updateChannelInputSchema = z.object({
  ...conversationRef,
  name: channelNameSchema.optional(),
  topic: z.string().trim().max(CHANNEL_TOPIC_MAX).optional(),
  description: z.string().trim().max(CHANNEL_DESCRIPTION_MAX).optional(),
}).refine((value) => value.name !== undefined || value.topic !== undefined || value.description !== undefined, { message: "Choose something to change." });

export const channelCreationPolicyInputSchema = z.object({ workspaceId: id });

export const setChannelCreationPolicyInputSchema = z.object({
  workspaceId: id,
  policy: z.enum(CHANNEL_CREATION_POLICIES),
});

// ---------------------------------------------------------------------------
// conversation router (FR-10, FR-14, FR-24, FR-25)
// ---------------------------------------------------------------------------

export const listConversationsInputSchema = z.object({ workspaceId: id });

export const getConversationInputSchema = z.object(conversationRef);

// Marks read up to the newest message the reader has seen (or everything).
export const markConversationReadInputSchema = z.object({
  ...conversationRef,
  messageId: id.optional(),
});

// Moves the read point to just before this message (FR-24).
export const markConversationUnreadInputSchema = z.object({
  ...conversationRef,
  messageId: id,
});

export const setConversationNotifyLevelInputSchema = z.object({
  ...conversationRef,
  level: z.enum(CONVERSATION_NOTIFY_LEVELS),
});

// "Close" in the sidebar until a new message arrives (FR-14).
export const hideConversationInputSchema = z.object(conversationRef);

// ---------------------------------------------------------------------------
// direct router (FR-11 to FR-15)
// ---------------------------------------------------------------------------

const otherPeople = z.array(id).max(GROUP_OTHERS_MAX, `Up to ${GROUP_OTHERS_MAX} people besides you.`)
  .refine((ids) => new Set(ids).size === ids.length, { message: "Each person can be added once." });

// An empty list (or only yourself) means "message yourself" (FR-13).
export const openDirectInputSchema = z.object({
  workspaceId: id,
  userIds: otherPeople,
});

export const directCandidatesInputSchema = z.object({
  workspaceId: id,
  query: z.string().trim().max(80).optional(),
});

// Anyone can leave a group message; nobody is added to or removed from one (FR-12).
export const leaveGroupInputSchema = z.object(conversationRef);

// ---------------------------------------------------------------------------
// Output types (TDD, APIs): UI rows build against these before the services.
// ---------------------------------------------------------------------------

export type ConversationPerson = {
  id: string;
  label: string;
  username: string | null;
  avatarKey: string | null;
};

// One row of the sidebar (FR-10, FR-14).
export type ConversationSummary = {
  id: string;
  workspaceId: string;
  kind: ConversationKind;
  // Channels only, without "#".
  name: string | null;
  // "#design", "Ada Lovelace", "Ada Lovelace (you)", "Ada, Sam and Lin".
  label: string;
  isGeneral: boolean;
  archived: boolean;
  memberCount: number;
  lastMessageAt: Date | null;
  // Capped at 100; the UI shows "99+".
  unreadCount: number;
  mentionCount: number;
  // The participant's level, or the default for the kind.
  notifyLevel: ConversationNotifyLevel;
  // Direct and group messages: the other people (empty for yourself).
  participants: ConversationPerson[];
  // A direct message with only yourself.
  self: boolean;
};

// The conversation page's header and permissions.
export type ConversationDetail = ConversationSummary & {
  topic: string | null;
  description: string | null;
  createdByLabel: string;
  createdAt: Date;
  archivedAt: Date | null;
  // Whether the viewer is a participant (public channels can be read without).
  participant: boolean;
  lastReadAt: Date | null;
  can: {
    post: boolean;
    join: boolean;
    leave: boolean;
    addPeople: boolean;
    removePeople: boolean;
    rename: boolean;
    editTopic: boolean;
    archive: boolean;
  };
};

export type ChannelBrowseItem = {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  joined: boolean;
  archivedAt: Date | null;
};

export type ChannelMemberItem = ConversationPerson & {
  role: "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
  joinedAt: Date;
  steward: boolean;
  // The team they joined through, "via @platform" (H7 FR-11); never told to a guest.
  viaTeam: string | null;
};

// direct.open: an existing conversation, or a draft created with the first message.
export type DirectOpenResult =
  | { conversationId: string; draftKey: null }
  | { conversationId: null; draftKey: string; participants: ConversationPerson[] };

export type CreateChannelInput = z.infer<typeof createChannelInputSchema>;
export type BrowseChannelsInput = z.infer<typeof browseChannelsInputSchema>;
export type ChannelRefInput = z.infer<typeof channelRefInputSchema>;
export type AddChannelMembersInput = z.infer<typeof addChannelMembersInputSchema>;
export type RemoveChannelMemberInput = z.infer<typeof removeChannelMemberInputSchema>;
export type ChannelMembersInput = z.infer<typeof channelMembersInputSchema>;
export type UpdateChannelInput = z.infer<typeof updateChannelInputSchema>;
export type ChannelCreationPolicyInput = z.infer<typeof channelCreationPolicyInputSchema>;
export type SetChannelCreationPolicyInput = z.infer<typeof setChannelCreationPolicyInputSchema>;
export type ListConversationsInput = z.infer<typeof listConversationsInputSchema>;
export type GetConversationInput = z.infer<typeof getConversationInputSchema>;
export type MarkConversationReadInput = z.infer<typeof markConversationReadInputSchema>;
export type MarkConversationUnreadInput = z.infer<typeof markConversationUnreadInputSchema>;
export type SetConversationNotifyLevelInput = z.infer<typeof setConversationNotifyLevelInputSchema>;
export type HideConversationInput = z.infer<typeof hideConversationInputSchema>;
export type OpenDirectInput = z.infer<typeof openDirectInputSchema>;
export type DirectCandidatesInput = z.infer<typeof directCandidatesInputSchema>;
export type LeaveGroupInput = z.infer<typeof leaveGroupInputSchema>;
