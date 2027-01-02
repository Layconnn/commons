"use client";

import { X } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from "react";

// The page's side panel (knowledge TDD, Client): comments, history and the
// meeting panel open here, one at a time. Docked on the right at 1280 px and
// wider; a bottom sheet below (NFR-5). PageView owns which one is open and
// shares it through context, so any part of the page can open a panel (a
// "Comment" action opens comments).

export type PagePanel = "comments" | "history" | "meeting";

type PanelContextValue = { panel: PagePanel | null; open: (panel: PagePanel) => void; close: () => void };

export const PagePanelContext = createContext<PanelContextValue>({ panel: null, open: () => undefined, close: () => undefined });
export const usePagePanel = () => useContext(PagePanelContext);

// The frame a panel renders itself in: a titled region with a close button.
// Escape closes it and focus returns to what opened it.
export function SidePanelFrame({ title, onClose, actions, children }: { title: string; onClose: () => void; actions?: ReactNode; children: ReactNode }) {
  const titleId = useId();
  const frame = useRef<HTMLElement>(null);
  useEffect(() => {
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    frame.current?.focus();
    return () => returnFocus?.focus();
  }, []);
  return <aside
    ref={frame}
    tabIndex={-1}
    aria-labelledby={titleId}
    onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}
    className="canopy-panel canopy-rise fixed inset-x-0 bottom-0 z-40 flex max-h-[75dvh] min-w-0 flex-col rounded-sm border border-border bg-surface shadow-float outline-none xl:sticky xl:top-20 xl:z-auto xl:max-h-[calc(100dvh-6rem)] xl:w-[22rem] xl:shrink-0 xl:self-start xl:border-y-0 xl:border-r-0 xl:bg-transparent xl:shadow-none"
  >
    <div className="flex min-w-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
      <h2 id={titleId} className="type-card-title m-0 truncate">{title}</h2>
      <div className="flex items-center gap-1">
        {actions}
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`} className="grid size-9 pointer-coarse:size-11 place-items-center rounded-lg text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">{children}</div>
  </aside>;
}
