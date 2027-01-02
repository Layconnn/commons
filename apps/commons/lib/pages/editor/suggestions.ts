import type { Editor, Range } from "@tiptap/core";
import type { SuggestionKeyDownProps, SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";

// The editor's pickers (knowledge FRD, FR-15, FR-17, FR-18): "/" for blocks,
// "@" for members and "[[" for pages, decisions and discussions. Tiptap's
// Suggestion plugin finds the trigger and the query; this hub hands them to
// the one React listbox that is open (SlashMenu, MentionPicker, LinkPicker)
// and passes the editor's arrow, Enter, Tab and Escape keys to it.

export type SuggestionKind = "slash" | "mention" | "link";

export type SuggestionSnapshot = {
  kind: SuggestionKind;
  editor: Editor;
  query: string;
  range: Range;
  rect: (() => DOMRect | null) | null;
  // What choosing an option does (Suggestion's command).
  command: (props: unknown) => void;
  // "[[" opened from the "Decision" block: decisions only, embedded as cards.
  mode?: LinkMode;
};

export type LinkMode = "link" | "decision";

type KeyHandler = (event: KeyboardEvent) => boolean;

export class SuggestionHub {
  private snapshot: SuggestionSnapshot | null = null;
  private listeners = new Set<() => void>();
  private keyHandler: KeyHandler | null = null;
  private nextLinkMode: LinkMode = "link";

  get = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  open(kind: SuggestionKind, props: Pick<SuggestionProps, "editor" | "query" | "range" | "clientRect" | "command">) {
    const mode = kind === "link" ? (this.snapshot?.kind === "link" ? this.snapshot.mode : this.nextLinkMode) : undefined;
    if (kind === "link") this.nextLinkMode = "link";
    this.snapshot = { kind, editor: props.editor, query: props.query, range: props.range, rect: props.clientRect ?? null, command: props.command, mode };
    this.emit();
  }

  // The next "[[" picker opens in this mode (the "Decision" block sets it
  // just before typing "[[" for the member).
  pickNextLink(mode: LinkMode) {
    this.nextLinkMode = mode;
  }

  close(kind?: SuggestionKind) {
    if (!this.snapshot || (kind && this.snapshot.kind !== kind)) return;
    this.snapshot = null;
    this.keyHandler = null;
    this.emit();
  }

  // The open listbox takes the keys it handles (arrows, Enter, Tab).
  setKeyHandler(handler: KeyHandler | null) {
    this.keyHandler = handler;
  }

  keyDown(event: KeyboardEvent): boolean {
    if (!this.snapshot) return false;
    if (event.key === "Escape") {
      this.close();
      return true;
    }
    return this.keyHandler?.(event) ?? false;
  }

  // The render hooks a Suggestion plugin of this kind uses.
  render(kind: SuggestionKind): NonNullable<SuggestionOptions["render"]> {
    return () => ({
      onStart: (props: SuggestionProps) => this.open(kind, props),
      onUpdate: (props: SuggestionProps) => this.open(kind, props),
      onKeyDown: ({ event }: SuggestionKeyDownProps) => this.keyDown(event),
      onExit: () => this.close(kind),
    });
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}
