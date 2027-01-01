import { useCallback, useEffect, useRef } from "react";

// Keeps the keyboard where the person is when the control they pressed is
// replaced by another: the named element gets focus after the next render.
// Only ever called from a press, so a notice that appears never takes focus.
export function useFocusNext(): (id: string) => void {
  const next = useRef<string | null>(null);
  useEffect(() => {
    const id = next.current;
    if (!id) return;
    next.current = null;
    document.getElementById(id)?.focus();
  });
  return useCallback((id: string) => { next.current = id; }, []);
}

type Words = { start: number; end: number; matched: string };

function select(element: HTMLInputElement | HTMLTextAreaElement, { start, end, matched }: Words) {
  // The text may have moved on since it was matched: find the same words again.
  const text = element.value;
  const from = text.slice(start, end) === matched ? start : text.indexOf(matched);
  if (from === -1) element.setSelectionRange(text.length, text.length);
  else element.setSelectionRange(from, from + matched.length);
  element.focus();
  element.scrollIntoView?.({ block: "nearest" });
}

// "Change it": puts the cursor on the matched words.
export function selectWords(fieldId: string, words: Words) {
  const element = document.getElementById(fieldId);
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return;
  const hidden = element.closest("[hidden]");
  if (!hidden) { select(element, words); return; }
  // A Markdown field showing its preview: go back to Write first, which focuses on the next frame.
  hidden.parentElement?.querySelector<HTMLButtonElement>('[aria-label="Editor mode"] button')?.click();
  requestAnimationFrame(() => requestAnimationFrame(() => select(element, words)));
}
