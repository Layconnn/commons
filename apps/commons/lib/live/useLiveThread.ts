"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { scrollPageBy } from "@/lib/motion";

// Keeping the reader's place while a live list changes (live updates FR-14,
// FR-15). Items carry data-live-id; the hooks find them in the container.

type Anchor = { element: HTMLElement; top: number };

function itemsIn(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>("[data-live-id]")];
}

// Where an element sits in the window, from layout alone: replies animate in
// with a small transform, which getBoundingClientRect would include and
// which would then be "corrected" once the animation ends.
function layoutTop(element: HTMLElement) {
  let top = 0;
  for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
  return top - window.scrollY;
}

// Where an item's own part ends: a reply holds the replies under it, and those
// are items of their own.
function ownBottom(element: HTMLElement) {
  const inner = itemsIn(element).find((item) => item.offsetParent !== null);
  return inner ? layoutTop(inner) : layoutTop(element) + element.offsetHeight;
}

// A reply box marked data-live-hold, while someone is writing in it and it is in the window.
function writingIn() {
  const box = document.activeElement?.closest<HTMLElement>("[data-live-hold]");
  if (!box) return null;
  const top = layoutTop(box);
  return top < window.innerHeight && top + box.offsetHeight > 0 ? box : null;
}

// How many items are remembered, in case a live update takes the first away.
const ANCHORS = 6;

// Remembers the first items visible at the top of the window and, after the
// list re-renders, scrolls by however much they moved, so content added or
// removed above never moves what you are reading. A reply box someone is writing
// in is what stays still instead: replies land above it. Returns `hold`, which
// keeps one item still while something is loaded above it, and `restore`, for a
// part of the list with data of its own to call as that data lands.
export function useScrollAnchor(containerRef: RefObject<HTMLElement | null>, version: unknown) {
  const anchors = useRef<Anchor[]>([]);
  const held = useRef<HTMLElement | null>(null);
  // The list itself appears with its first data.
  const ready = Boolean(version);

  const record = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const still = (held.current?.isConnected ? held.current : null) ?? writingIn();
    const elements = still ? [still] : itemsIn(container).filter((element) => element.offsetParent !== null && ownBottom(element) > 0).slice(0, ANCHORS);
    anchors.current = elements.map((element) => ({ element, top: layoutTop(element) }));
  }, [containerRef]);

  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(record);
    };
    // Nothing is kept until the reader has scrolled or is writing: a page still
    // settling as it opens stays at its top.
    const onFocus = () => { if (anchors.current.length || writingIn()) soon(); };
    window.addEventListener("scroll", soon, { passive: true });
    document.addEventListener("focusin", onFocus);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon);
      document.removeEventListener("focusin", onFocus);
    };
  }, [ready, record]);

  const restore = useCallback(() => {
    // A reply box that closed is still there, hidden, and has no place.
    const saved = anchors.current.find((anchor) => anchor.element.isConnected && anchor.element.offsetParent !== null);
    if (!saved) return;
    const moved = layoutTop(saved.element) - saved.top;
    if (Math.abs(moved) >= 1) scrollPageBy(moved);
  }, []);

  // After the list re-renders with new data.
  useLayoutEffect(restore, [restore, version]);

  // And whenever the thread changes size later (an image or avatar loading,
  // text wrapping after fonts load), which a data change alone would miss. When
  // only the page around it changes (a form opens above), places are read again.
  useEffect(() => {
    const container = containerRef.current;
    if (!ready || !container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      if (entries.some((entry) => entry.target === container)) restore();
      else if (anchors.current.length) record();
    });
    observer.observe(container);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, [containerRef, ready, record, restore]);

  const hold = useCallback(async (id: string | undefined, load: () => Promise<unknown>) => {
    const element = id ? containerRef.current?.querySelector<HTMLElement>(`[data-live-id="${CSS.escape(id)}"]`) ?? null : null;
    held.current = element;
    record();
    try {
      await load();
    } finally {
      // Two frames: the new items are laid out, then corrected for.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (held.current === element) held.current = null;
        record();
      }));
    }
  }, [containerRef, record]);

  return { hold, restore };
}

// Calls back with a reply that was just posted, once the list shows it: the
// list may draw a moment after the post is answered. Null if it never does.
export function whenShown(commentId: string, then: (item: HTMLElement | null) => void, frames = 30) {
  const item = document.getElementById(`comment-${commentId}`);
  if (item || !frames) then(item);
  else requestAnimationFrame(() => whenShown(commentId, then, frames - 1));
}

export type NewItem = { id: string; from: string; own: boolean };

// Counts items that arrived after the first load, were not written by the
// viewer, and are out of sight. Choosing the pill scrolls to the first;
// seeing them clears it. Items come newest first, as the queries give them: what
// follows the last known one was loaded from further back, and is not new.
export function useNewItems(containerRef: RefObject<HTMLElement | null>, items: NewItem[], ready: boolean, onArrive?: (arrived: NewItem[]) => void) {
  const known = useRef<Set<string> | null>(null);
  const arrive = useRef(onArrive);
  useEffect(() => { arrive.current = onArrive; });
  const [unseen, setUnseen] = useState<NewItem[]>([]);

  useEffect(() => {
    if (!ready) return;
    if (known.current === null) {
      known.current = new Set(items.map((item) => item.id));
      return;
    }
    const lastKnown = items.findLastIndex((item) => known.current!.has(item.id));
    const arrived = items.filter((item, index) => !known.current!.has(item.id) && (lastKnown < 0 || index < lastKnown));
    for (const item of items) known.current.add(item.id);
    const fromOthers = arrived.filter((item) => !item.own);
    if (fromOthers.length) arrive.current?.(fromOthers);
    const container = containerRef.current;
    const outOfSight = arrived.filter((item) => {
      if (item.own) return false;
      const element = container?.querySelector<HTMLElement>(`[data-live-id="${CSS.escape(item.id)}"]`);
      if (!element) return true;
      const box = element.getBoundingClientRect();
      return box.top > window.innerHeight || box.bottom < 0;
    });
    if (outOfSight.length) setUnseen((current) => [...current, ...outOfSight]);
  }, [items, ready, containerRef]);

  // Clears each one as it scrolls into view.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !unseen.length || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const seen = new Set(entries.filter((entry) => entry.isIntersecting).map((entry) => (entry.target as HTMLElement).dataset.liveId));
      if (seen.size) setUnseen((current) => current.filter((item) => !seen.has(item.id)));
    });
    for (const item of unseen) {
      const element = container.querySelector(`[data-live-id="${CSS.escape(item.id)}"]`);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [containerRef, unseen]);

  const jump = useCallback(() => {
    const first = unseen[0];
    const element = first ? containerRef.current?.querySelector<HTMLElement>(`[data-live-id="${CSS.escape(first.id)}"]`) : null;
    element?.scrollIntoView({ block: "center" });
    element?.querySelector<HTMLElement>("article")?.focus({ preventScroll: true });
  }, [containerRef, unseen]);

  return { unseen, jump };
}

// "1 new reply" / "3 new replies" / "2 new replies from Sam Adeyemi".
export function newRepliesLabel(unseen: NewItem[]) {
  const count = unseen.length;
  const people = new Set(unseen.map((item) => item.from));
  const noun = count === 1 ? "new reply" : "new replies";
  return people.size === 1 ? `${count} ${noun} from ${[...people][0]}` : `${count} ${noun}`;
}

// Keeps a list in the order it was first shown while live updates refresh it
// (FR-12): items update in place, deleted ones go, new ones join at the end.
// A new resetKey (another search) starts a fresh order.
export function useStableOrder<T>(items: T[], keyOf: (item: T) => string, resetKey: string): T[] {
  const [order, setOrder] = useState<{ resetKey: string; keys: string[] }>({ resetKey, keys: [] });
  const byKey = new Map(items.map((item) => [keyOf(item), item]));
  const previous = order.resetKey === resetKey ? order.keys : [];
  const kept = previous.filter((key) => byKey.has(key));
  const added = items.map(keyOf).filter((key) => !kept.includes(key));
  const keys = [...kept, ...added];
  if (order.resetKey !== resetKey || keys.join("|") !== order.keys.join("|")) setOrder({ resetKey, keys });
  return keys.map((key) => byKey.get(key)!);
}
