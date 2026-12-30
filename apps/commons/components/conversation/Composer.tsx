"use client";

import type { ConversationKind } from "@repo/validators/conversation";
import { PollButton } from "@/components/poll/PollButton";

// The message composer (F5, FR-16): Markdown, mentions and files; Enter sends,
// Shift+Enter adds a line, Up edits the last message.
// Cross-row stub (real time TDD, Client): row 3 replaces the body. Until then it renders nothing.
export type ComposerProps = {
  workspaceId: string;
  conversationId: string;
  kind: ConversationKind;
  // "#design" or "Ada Lovelace", for the placeholder and labels.
  label: string;
  disabled?: boolean;
};

export function Composer(props: ComposerProps) {
  void props;
  return (
    <>
      {/* H3 slots (composer): real-time rows replace their own placeholder with one line. */}
      {/* H3 row 5: const typing = useTypingEmitter({ workspaceId, conversationId, enabled: !disabled }); (call onInput on change, onSent after a send) */}
      <PollButton workspaceId={props.workspaceId} conversationId={props.conversationId} disabled={props.disabled} />
      {/* H3 row 7: <SendLaterButton workspaceId={workspaceId} target={{ conversationId }} body={body} disabled={disabled} onScheduled={clear} /> */}
      {/* H3 row 8: <SlashMenu workspaceId={workspaceId} place={kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? "channel" : "direct"} conversationId={conversationId} text={body} onReplace={setBody} onRan={clear} /> */}
      {/* /H3 slots */}
    </>
  );
}
