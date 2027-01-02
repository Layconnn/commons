"use client";

import type { ReactNode, SyntheticEvent } from "react";
import { createPortal } from "react-dom";

// Scheduling dialogs open from inside other things: a composer's form, a
// message's or reply's menu. They render in a portal on the body, and events
// stop at this layer, so a submit, a key press or a click inside never
// reaches the composer's form or the menu behind (React bubbles events through
// portals to the component tree).
const stop = (event: SyntheticEvent) => event.stopPropagation();

export function DialogLayer({ children }: { children: ReactNode }) {
  // Dialogs open after a click, so the document is always there.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div onSubmit={stop} onKeyDown={stop} onClick={stop} onPointerDown={stop} onMouseDown={stop} onFocus={stop} onBlur={stop}>{children}</div>,
    document.body,
  );
}
