"use client";

import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";

import { AppIcon } from "@/components/common/AppIcon";

import { railRow } from "./rail";

// The less used entries of a group in the side menu (arch redesign FRD, "Every
// entry in today's rail"). Open until a person closes it; this browser
// remembers that. It opens by itself while the current page is inside it, and
// can be closed there too, until they go to another page.
const KEY = "commons.rail.more-closed.";
const listeners = new Set<() => void>();
// What this page last chose, for when the browser keeps nothing.
const chosen = new Map<string, boolean>();

function isClosed(group: string) {
  const choice = chosen.get(group);
  if (choice !== undefined) return choice;
  try {
    return window.localStorage.getItem(KEY + group) === "1";
  } catch {
    return false;
  }
}

function setClosed(group: string, closed: boolean) {
  chosen.set(group, closed);
  try {
    if (closed) window.localStorage.setItem(KEY + group, "1");
    else window.localStorage.removeItem(KEY + group);
  } catch {
    // Storage can be unavailable (private windows); the choice lasts for this page.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function RailMore({ group, of, active, collapsed = false, children }: {
  /** What the choice is remembered under. */
  group: string;
  /** Said after "More" by a screen reader, because the menu has two. */
  of: string;
  /** The current page is one of these entries. */
  active: boolean;
  collapsed?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const pathname = usePathname();
  const closed = useSyncExternalStore(subscribe, () => isClosed(group), () => false);
  const [closedOn, setClosedOn] = useState<string | null>(null);
  // Collapsed to icons there is no room for a name, so everything shows.
  const open = collapsed || (active ? closedOn !== pathname : !closed);
  const toggle = () => {
    setClosed(group, open);
    setClosedOn(open ? pathname : null);
  };
  return <>
    {collapsed ? null : <button type="button" aria-expanded={open} aria-controls={id} onClick={toggle} className={railRow()}>
      <span>More</span><span className="sr-only"> {of}</span>
      <AppIcon name="chevron" className={`ml-auto size-4 shrink-0 text-sidebar-muted transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
    </button>}
    <div key="entries" id={id} hidden={!open} className={open ? "flex flex-col" : undefined}>{children}</div>
  </>;
}
