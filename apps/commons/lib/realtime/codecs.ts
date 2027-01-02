// Small codecs the real time rows share (real time TDD): the message keyset
// cursor, the key that makes one direct or group conversation per set of
// people, and the draft key direct.open returns before the first message.

export type MessageCursor = { createdAt: Date; id: string };

const encode = (text: string) => btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const decode = (value: string) => atob(value.replace(/-/g, "+").replace(/_/g, "/"));

// Keyset pagination on (createdAt, id) (TDD, Performance).
export function encodeMessageCursor(cursor: MessageCursor): string {
  return encode(`${cursor.createdAt.toISOString()}|${cursor.id}`);
}

export function decodeMessageCursor(value: string): MessageCursor | null {
  try {
    const [iso, id, ...rest] = decode(value).split("|");
    if (!iso || !id || rest.length || !/^[a-z0-9]{8,64}$/i.test(id)) return null;
    const createdAt = new Date(iso);
    return Number.isNaN(createdAt.getTime()) ? null : { createdAt, id };
  } catch {
    return null;
  }
}

// Participant ids, sorted and joined by ",": the Conversation.dmKey (FR-11,
// FR-12). Message yourself is the key of only your id (FR-13).
export function dmKey(userIds: string[]): string {
  return [...new Set(userIds)].sort().join(",");
}

// Everyone in a direct or group message: you and the people you chose.
export function directParticipants(selfId: string, others: string[]): string[] {
  return [...new Set([selfId, ...others])].sort();
}

export function directKindFor(participants: string[]): "DIRECT" | "GROUP" {
  return participants.length <= 2 ? "DIRECT" : "GROUP";
}

// direct.open's draft key: the other people, so the first send can create it.
export function encodeDraftKey(others: string[]): string {
  return encode(`dm|${dmKey(others)}`);
}

export function decodeDraftKey(value: string): string[] | null {
  try {
    const [prefix, key, ...rest] = decode(value).split("|");
    if (prefix !== "dm" || rest.length || key === undefined) return null;
    const ids = key ? key.split(",") : [];
    return ids.every((id) => /^[a-z0-9]{8,64}$/i.test(id)) ? ids : null;
  } catch {
    return null;
  }
}
