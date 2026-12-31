import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";

import { bindingFromState, resolveAnchor, type ResolvedAnchor, type SelectionAnchor, type ThreadAnchor } from "../anchors";

// Comment highlights (knowledge FRD, FR-34, FR-37): decorations over each open
// thread's range, resolved from its Yjs relative positions (lib/pages/anchors.ts),
// never marks in the document.
//
// The editor and the comments panel live in different parts of the page, so
// they meet in a small store per page: the panel puts the open threads in it
// and opens new threads from the draft "Comment" leaves there; the editor
// draws the highlights, reports where each thread is (document order, or
// Detached), marks the thread whose text holds the cursor, and selects a
// thread's text when the panel asks. Highlights use an underline and a
// background, never colour alone (NFR-4).

export type CommentStoreState = {
  // Open threads, as the panel last loaded them.
  threads: ThreadAnchor[];
  // Where each thread is in the editor's document; empty until an editor reports.
  resolved: Record<string, ResolvedAnchor>;
  // Whether an editor is drawing this page's highlights.
  editor: boolean;
  activeId: string | null;
  // A new thread waiting for its first comment ("Comment" on a selection or block).
  draft: SelectionAnchor | null;
  // Bumped when something asks for the panel to open (a highlight clicked).
  openRequest: number;
  // Bumped with a thread id when the panel asks the editor to show its text.
  jump: { id: string; n: number } | null;
};

type Listener = () => void;

export type CommentStore = {
  get: () => CommentStoreState;
  subscribe: (listener: Listener) => () => void;
  setThreads: (threads: ThreadAnchor[]) => void;
  setResolved: (resolved: Record<string, ResolvedAnchor>) => void;
  setEditor: (present: boolean) => void;
  setActive: (id: string | null) => void;
  startDraft: (draft: SelectionAnchor) => void;
  clearDraft: () => void;
  requestOpen: (threadId?: string) => void;
  jumpTo: (threadId: string) => void;
};

const EMPTY: CommentStoreState = { threads: [], resolved: {}, editor: false, activeId: null, draft: null, openRequest: 0, jump: null };

export function createCommentStore(): CommentStore {
  let state = EMPTY;
  const listeners = new Set<Listener>();
  const set = (patch: Partial<CommentStoreState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setThreads: (threads) => set({ threads }),
    setResolved: (resolved) => set({ resolved }),
    setEditor: (editor) => set(editor ? { editor } : { editor, resolved: {} }),
    setActive: (activeId) => { if (state.activeId !== activeId) set({ activeId }); },
    startDraft: (draft) => set({ draft, activeId: null, openRequest: state.openRequest + 1 }),
    clearDraft: () => set({ draft: null }),
    requestOpen: (threadId) => set({ openRequest: state.openRequest + 1, ...(threadId ? { activeId: threadId } : {}) }),
    jumpTo: (id) => set({ jump: { id, n: (state.jump?.n ?? 0) + 1 }, activeId: id }),
  };
}

const stores = new Map<string, CommentStore>();

// One store per page for the life of the tab.
export function commentStore(pageId: string): CommentStore {
  let store = stores.get(pageId);
  if (!store) {
    store = createCommentStore();
    stores.set(pageId, store);
  }
  return store;
}

// Underline and background, in light and dark; the active thread is stronger.
export const HIGHLIGHT_CLASS = "page-comment-highlight cursor-pointer rounded-[2px] bg-attention-soft underline decoration-attention decoration-2 underline-offset-[3px]";
export const ACTIVE_HIGHLIGHT_CLASS = "page-comment-highlight-active outline-2 outline-attention";

type HighlightState = { decorations: DecorationSet; resolved: Record<string, ResolvedAnchor>; version: number };

export const commentHighlightsKey = new PluginKey<HighlightState>("commentHighlights");

// Each thread's place, and the decorations that show the attached ones.
export function computeHighlights(doc: PMNode, state: EditorState | null, threads: readonly ThreadAnchor[], activeId: string | null) {
  const binding = state ? bindingFromState(state) : null;
  const resolved: Record<string, ResolvedAnchor> = {};
  const decorations: Decoration[] = [];
  for (const thread of threads) {
    const place = resolveAnchor(doc, binding, thread);
    resolved[thread.id] = place;
    if (place.status !== "attached") continue;
    const attrs = {
      class: thread.id === activeId ? `${HIGHLIGHT_CLASS} ${ACTIVE_HIGHLIGHT_CLASS}` : HIGHLIGHT_CLASS,
      "data-thread-id": thread.id,
    };
    if (place.whole) decorations.push(Decoration.node(place.from, place.to, attrs));
    else decorations.push(Decoration.inline(place.from, place.to, attrs, { inclusiveStart: false, inclusiveEnd: false }));
  }
  return { resolved, decorations: DecorationSet.create(doc, decorations) };
}

// The thread whose highlight holds a position (the smallest range wins).
export function threadAt(resolved: Record<string, ResolvedAnchor>, pos: number): string | null {
  let best: { id: string; size: number } | null = null;
  for (const [id, place] of Object.entries(resolved)) {
    if (place.status !== "attached" || pos < place.from || pos > place.to) continue;
    const size = place.to - place.from;
    if (!best || size <= best.size) best = { id, size };
  }
  return best?.id ?? null;
}

const REFRESH_MS = 250;

export type CommentHighlightOptions = { pageId: string | null };

export const commentHighlights = Extension.create<CommentHighlightOptions>({
  name: "commentHighlights",

  addOptions() {
    return { pageId: null };
  },

  addProseMirrorPlugins() {
    const pageId = this.options.pageId;
    if (!pageId) return [];
    const store = commentStore(pageId);
    const compute = (doc: PMNode, state: EditorState | null, version: number): HighlightState => {
      const { threads, activeId } = store.get();
      return { ...computeHighlights(doc, state, threads, activeId), version };
    };

    return [new Plugin<HighlightState>({
      key: commentHighlightsKey,
      state: {
        init: (_, state) => compute(state.doc, state, 0),
        apply(tr: Transaction, value, oldState) {
          // A refresh (threads changed, or local typing settled) and remote
          // changes (y-sync has already updated its mapping) resolve every
          // anchor again; local typing maps the decorations meanwhile.
          const remote = Boolean(tr.getMeta(ySyncPluginKey)?.isChangeOrigin);
          if (tr.getMeta(commentHighlightsKey) || remote) return compute(tr.doc, oldState, value.version + 1);
          if (!tr.docChanged) return value;
          return { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) };
        },
      },
      props: {
        decorations: (state) => commentHighlightsKey.getState(state)?.decorations ?? DecorationSet.empty,
        // Selecting a highlight opens its thread (F9).
        handleClick(_view, _pos, event) {
          const target = event.target instanceof Element ? event.target.closest("[data-thread-id]") : null;
          const id = target?.getAttribute("data-thread-id");
          if (id) store.requestOpen(id);
          return false;
        },
      },
      view(view: EditorView) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let lastJump = store.get().jump?.n ?? 0;
        let lastThreads = store.get().threads;
        let lastActive = store.get().activeId;
        const refresh = () => {
          if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(commentHighlightsKey, { refresh: true }).setMeta("addToHistory", false));
        };
        const show = (id: string) => {
          const place = commentHighlightsKey.getState(view.state)?.resolved[id];
          if (view.isDestroyed || !place || place.status !== "attached") return;
          const selection = place.whole ? TextSelection.near(view.state.doc.resolve(place.from)) : TextSelection.create(view.state.doc, place.from, place.to);
          view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
          view.focus();
        };
        const unsubscribe = store.subscribe(() => {
          const next = store.get();
          if (next.threads !== lastThreads || next.activeId !== lastActive) {
            lastThreads = next.threads;
            lastActive = next.activeId;
            queueMicrotask(refresh);
          }
          if (next.jump && next.jump.n !== lastJump) {
            lastJump = next.jump.n;
            const id = next.jump.id;
            queueMicrotask(() => show(id));
          }
        });
        store.setEditor(true);
        store.setResolved(commentHighlightsKey.getState(view.state)?.resolved ?? {});
        return {
          update(current, previous) {
            const now = commentHighlightsKey.getState(current.state);
            const before = commentHighlightsKey.getState(previous);
            if (now && now.version !== before?.version) store.setResolved(now.resolved);
            // Local typing: resolve again once it settles (collapsed ranges
            // detach, quotes re-anchor).
            if (current.state.doc !== previous.doc && now?.version === before?.version) {
              if (timer) clearTimeout(timer);
              timer = setTimeout(refresh, REFRESH_MS);
            }
            // The cursor inside a highlight marks its thread.
            if (now && !current.state.selection.eq(previous.selection)) {
              const id = threadAt(now.resolved, current.state.selection.from);
              if (id) store.setActive(id);
            }
          },
          destroy() {
            if (timer) clearTimeout(timer);
            unsubscribe();
            store.setEditor(false);
          },
        };
      },
    })];
  },
});
