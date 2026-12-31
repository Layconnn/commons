"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { floatPanelClasses } from "@/components/ui/overlay";
import type { SuggestionHub, SuggestionKind, SuggestionSnapshot } from "@/lib/pages/editor/suggestions";

// The listbox behind "/", "@" and "[[" (knowledge FRD, FR-15, FR-17, FR-18;
// NFR-4). Focus stays in the editor: the editor (role textbox) points at the
// active option with aria-activedescendant, so screen readers announce it as
// Up and Down move; Enter or Tab chooses, Escape closes. Placed under the
// trigger, or above it when there is no room, inside the visual viewport.

export type SuggestionOption = {
  id: string;
  label: string;
  hint?: string | null;
  icon?: ReactNode;
  group?: string;
};

export function useSuggestion(hub: SuggestionHub, kind: SuggestionKind): SuggestionSnapshot | null {
  const snapshot = useSyncExternalStore(hub.subscribe, hub.get, () => null);
  return snapshot?.kind === kind ? snapshot : null;
}

const PANEL_WIDTH = 320;
const PANEL_MAX_HEIGHT = 320;

function placement(rect: DOMRect | null) {
  if (!rect || typeof window === "undefined") return null;
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const left = viewport?.offsetLeft ?? 0;
  const height = viewport?.height ?? window.innerHeight;
  const width = viewport?.width ?? window.innerWidth;
  const below = top + height - rect.bottom - 12;
  const above = rect.top - top - 12;
  const placeAbove = below < 200 && above > below;
  const maxHeight = Math.max(120, Math.min(PANEL_MAX_HEIGHT, placeAbove ? above : below));
  const panelWidth = Math.min(PANEL_WIDTH, width - 16);
  return {
    left: Math.max(left + 8, Math.min(rect.left, left + width - panelWidth - 8)),
    top: placeAbove ? undefined : rect.bottom + 6,
    bottom: placeAbove ? window.innerHeight - rect.top + 6 : undefined,
    width: panelWidth,
    maxHeight,
  };
}

export function SuggestionList({ snapshot, hub, label, options, onChoose, status, footer }: {
  snapshot: SuggestionSnapshot;
  hub: SuggestionHub;
  // The listbox's name ("Blocks", "Members", "Link to").
  label: string;
  options: SuggestionOption[];
  onChoose: (index: number) => void;
  // Shown instead of options: "Searching…", "No matches".
  status?: string | null;
  footer?: ReactNode;
}) {
  const listId = useId();
  // A new query starts at the top.
  const [active, setActiveState] = useState({ query: snapshot.query, index: 0 });
  const index = active.query === snapshot.query ? active.index : 0;
  const selected = Math.min(index, Math.max(0, options.length - 1));
  const latest = useRef({ options, selected, onChoose, query: snapshot.query });
  useEffect(() => { latest.current = { options, selected, onChoose, query: snapshot.query }; });
  const setActive = (next: number) => setActiveState({ query: latest.current.query, index: next });

  useEffect(() => {
    hub.setKeyHandler((event) => {
      const { options: current, selected: at, onChoose: choose, query } = latest.current;
      const move = (next: number) => setActiveState({ query, index: next });
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!current.length) return true;
        const step = event.key === "ArrowDown" ? 1 : -1;
        move((at + step + current.length) % current.length);
        return true;
      }
      if (event.key === "Home" || event.key === "End") {
        if (!current.length) return false;
        move(event.key === "Home" ? 0 : current.length - 1);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        if (!current.length) return event.key === "Enter" ? false : true;
        choose(at);
        return true;
      }
      return false;
    });
    return () => hub.setKeyHandler(null);
  }, [hub]);

  const activeId = options.length ? `${listId}-${selected}` : undefined;
  // The editor announces the active option (combobox pattern on the textbox).
  useEffect(() => {
    const dom = snapshot.editor.view.dom;
    dom.setAttribute("aria-controls", listId);
    dom.setAttribute("aria-expanded", "true");
    dom.setAttribute("aria-autocomplete", "list");
    if (activeId) dom.setAttribute("aria-activedescendant", activeId);
    else dom.removeAttribute("aria-activedescendant");
    return () => {
      for (const name of ["aria-controls", "aria-expanded", "aria-autocomplete", "aria-activedescendant"]) dom.removeAttribute(name);
    };
  }, [snapshot.editor, listId, activeId]);

  useLayoutEffect(() => {
    if (!activeId) return;
    document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const place = placement(snapshot.rect?.() ?? null);
  if (!place || typeof document === "undefined") return null;

  const headers = options.map((option, position) => (option.group && option.group !== options[position - 1]?.group ? option.group : null));
  return createPortal(<div
    className={`${floatPanelClasses} fixed z-50 flex flex-col overflow-hidden p-1 shadow-float`}
    style={{ left: place.left, top: place.top, bottom: place.bottom, width: place.width, maxHeight: place.maxHeight }}
    // Clicks keep the editor's focus and selection.
    onMouseDown={(event) => event.preventDefault()}
  >
    <div id={listId} role="listbox" aria-label={label} className="min-h-0 flex-1 overflow-y-auto">
      {options.map((option, position) => {
        const header = headers[position];
        return <div key={option.id} role="presentation">
          {header ? <div role="presentation" className="px-2.5 pb-1 pt-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-muted">{header}</div> : null}
          <div
            id={`${listId}-${position}`}
            role="option"
            aria-selected={position === selected}
            onMouseEnter={() => setActive(position)}
            onClick={() => onChoose(position)}
            className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[0.8125rem] ${position === selected ? "bg-surface-active text-text-primary" : "text-text-secondary"}`}
          >
            {option.icon ? <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md border border-border-subtle bg-surface text-text-secondary">{option.icon}</span> : null}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-text-primary">{option.label}</span>
              {option.hint ? <span className="block truncate text-xs text-text-muted">{option.hint}</span> : null}
            </span>
          </div>
        </div>;
      })}
      {!options.length ? <p role="status" className="px-2.5 py-3 text-[0.8125rem] text-text-muted">{status ?? "No matches"}</p> : null}
    </div>
    {footer ? <div className="border-t border-border-subtle px-2.5 py-1.5 text-[11px] text-text-muted">{footer}</div> : null}
  </div>, document.body);
}
