"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { SlashPlace } from "@repo/validators/slash";
import { viewerTimeZone } from "@/components/scheduling/times";
import { parseSlash, slashQuery, unknownCommandText } from "@/lib/slash/parse";
import { matchCommands, usage, type SlashCommand } from "@/lib/slash/registry";

import { SlashActions, type SlashRequest } from "./SlashActions";

// The slash command menu (F13, FR-48): a listbox of the commands available
// here, filtered as the member types, keyboard operable.
//
// It sits in the composer's toolbar (a slot line) and works with whichever
// composer holds it: it listens on the composer's form in the capture phase,
// so while the text is a command its keys (Up, Down, Enter, Tab, Esc) and
// the form's submit reach it before the composer would send the text as a
// message. Text that is not a command is never touched. The field points at
// the listbox with aria-controls and aria-activedescendant, like the mention
// list does.
export type SlashMenuProps = {
  workspaceId: string;
  place: SlashPlace;
  conversationId?: string;
  discussionId?: string;
  parentCommentId?: string | null;
  // The composer's text; the menu shows while it starts with "/".
  text: string;
  // Completes a command in the composer.
  onReplace: (text: string) => void;
  // After a command ran: the composer clears.
  onRan: () => void;
};

type Placement = { left: number; width: number; maxHeight: number; top?: number; bottom?: number };

export function SlashMenu({ workspaceId, place, conversationId, discussionId, parentCommentId, text, onReplace, onRan }: SlashMenuProps) {
  const id = useId();
  const listId = `${id}-commands`;
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const anchor = useCallback((node: HTMLSpanElement | null) => setForm(node?.closest("form") ?? null), []);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  // The active option, for the query it was chosen in (a new query starts at the top).
  const [activeFor, setActiveFor] = useState<{ query: string | null; index: number }>({ query: null, index: 0 });
  // A refusal found before running, with the text it explains (typing something else clears it).
  const [refusal, setRefusal] = useState<{ text: string; message: string } | null>(null);
  // Commands handed to SlashActions, which mounts on the first one.
  const [request, setRequest] = useState<SlashRequest | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const timeZone = useMemo(() => viewerTimeZone(), []);
  // A submit the menu starts itself (/shrug) passes through.
  const passThrough = useRef(false);

  const query = slashQuery(text);
  const options = useMemo(() => (query === null ? [] : matchCommands(place, query)), [place, query]);
  const open = focused && query !== null && dismissed !== text;
  const selected = Math.min(activeFor.query === query ? activeFor.index : 0, Math.max(0, options.length - 1));
  const setActive = (index: number) => setActiveFor({ query, index });
  const refused = refusal && refusal.text === text ? refusal.message : null;

  const field = () => form?.querySelector("textarea") ?? null;
  const focusEnd = (value: string) => requestAnimationFrame(() => {
    const element = field();
    if (!element) return;
    element.focus();
    element.setSelectionRange(value.length, value.length);
  });

  const complete = (command: SlashCommand) => {
    const value = `/${command.name}${command.args ? " " : ""}`;
    onReplace(value);
    focusEnd(value);
    // An argument-free command is complete: the menu closes on it.
    if (!command.args) setDismissed(value);
  };

  // Sends text through the composer's own submit, like any message.
  const sendText = (value: string) => {
    onReplace(value);
    passThrough.current = true;
    form?.requestSubmit();
  };

  // Runs the text as a command (or explains why it cannot run).
  const runText = (value: string, options: { postNow?: boolean } = {}) => {
    const parsed = parseSlash(value, { place, now: new Date(), timeZone });
    switch (parsed.kind) {
      case "none":
      case "escape":
        return;
      case "typing":
        if (parsed.query) setRefusal({ text: value, message: unknownCommandText(parsed.query) });
        return;
      case "error":
        setRefusal({ text: value, message: parsed.message });
        return;
      case "action":
        setRefusal(null);
        if (parsed.action.type === "shrug") { sendText(parsed.action.body); return; }
        setRequest((current) => ({ seq: (current?.seq ?? 0) + 1, action: parsed.action, text: value, postNow: Boolean(options.postNow) }));
    }
  };

  // Latest values for the native listeners.
  const latest = useRef({ text, open, options, selected, place, runText, complete, onReplace, setActive });
  useLayoutEffect(() => {
    latest.current = { text, open, options, selected, place, runText, complete, onReplace, setActive };
  });

  // Focus inside the composer opens the menu; leaving it closes the menu.
  useEffect(() => {
    if (!form) return;
    const onFocusIn = () => setFocused(true);
    const onFocusOut = (event: FocusEvent) => { if (!form.contains(event.relatedTarget as Node | null)) setFocused(false); };
    form.addEventListener("focusin", onFocusIn);
    form.addEventListener("focusout", onFocusOut);
    return () => { form.removeEventListener("focusin", onFocusIn); form.removeEventListener("focusout", onFocusOut); };
  }, [form]);

  // Keys and submit, before the composer sees them.
  useEffect(() => {
    if (!form) return;
    const stop = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName !== "TEXTAREA" || event.isComposing) return;
      // The mention list is open: its keys win.
      const controls = target.getAttribute("aria-controls");
      if (controls && controls !== listId) return;
      const now = latest.current;
      if (!now.text.startsWith("/")) return;
      if (now.open && now.options.length) {
        const count = now.options.length;
        if (event.key === "ArrowDown") { stop(event); now.setActive((now.selected + 1) % count); return; }
        if (event.key === "ArrowUp") { stop(event); now.setActive((now.selected - 1 + count) % count); return; }
        if (event.key === "Tab" && !event.shiftKey) { stop(event); now.complete(now.options[now.selected]!); return; }
        if (event.key === "Escape") { stop(event); setDismissed(now.text); return; }
        if (event.key === "Enter" && !event.shiftKey) {
          stop(event);
          const command = now.options[now.selected]!;
          // "/help" typed in full runs; anything else completes first.
          if (!command.args && now.text.slice(1).toLowerCase() === command.name) now.runText(now.text);
          else now.complete(command);
          return;
        }
      }
      if (now.open && event.key === "Escape" && slashQuery(now.text) !== null) { stop(event); setDismissed(now.text); return; }
      if (event.key !== "Enter" || event.shiftKey) return;
      const parsed = parseSlash(now.text, { place: now.place, now: new Date(), timeZone });
      // In a discussion Enter adds a line: only a complete command known here runs.
      if (now.place === "discussion" && parsed.kind !== "action") return;
      if (parsed.kind === "none") return;
      // "//": the composer sends it as text once the escape is removed (FR-55).
      if (parsed.kind === "escape") { now.onReplace(parsed.text); return; }
      stop(event);
      now.runText(now.text, { postNow: event.ctrlKey || event.metaKey });
    };
    const onSubmit = (event: SubmitEvent) => {
      if (passThrough.current) { passThrough.current = false; return; }
      const now = latest.current;
      if (!now.text.startsWith("/")) return;
      const parsed = parseSlash(now.text, { place: now.place, now: new Date(), timeZone });
      if (parsed.kind === "none") return;
      if (parsed.kind === "escape") { now.onReplace(parsed.text); return; }
      stop(event);
      now.runText(now.text);
    };
    form.addEventListener("keydown", onKeyDown, true);
    form.addEventListener("submit", onSubmit, true);
    return () => { form.removeEventListener("keydown", onKeyDown, true); form.removeEventListener("submit", onSubmit, true); };
  }, [form, listId, timeZone]);

  // Above the field when there is room (composers sit at the bottom), else below.
  useEffect(() => {
    if (!open || !form) return;
    const position = () => {
      const rect = form.querySelector("textarea")?.getBoundingClientRect();
      if (!rect) { setPlacement(null); return; }
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      const height = viewport?.height ?? window.innerHeight;
      const width = viewport?.width ?? window.innerWidth;
      const above = rect.top - top - 12;
      const below = top + height - rect.bottom - 12;
      const placeAbove = above >= 160 || above > below;
      const maxHeight = Math.max(96, Math.min(320, placeAbove ? above : below));
      const panelWidth = Math.min(420, Math.max(260, rect.width), width - 16);
      const x = Math.max(left + 8, Math.min(rect.left, left + width - panelWidth - 8));
      setPlacement(placeAbove
        ? { left: x, width: panelWidth, maxHeight, bottom: window.innerHeight - rect.top + 6 }
        : { left: x, width: panelWidth, maxHeight, top: rect.bottom + 6 });
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    window.visualViewport?.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      window.visualViewport?.removeEventListener("resize", position);
    };
  }, [open, form]);

  const showList = open && options.length > 0 && placement !== null;
  const showNoMatch = open && options.length === 0 && Boolean(query) && placement !== null;
  const activeId = showList ? `${listId}-${options[selected]?.name ?? ""}` : null;

  // The field points at the open listbox and its active option.
  useEffect(() => {
    const element = form?.querySelector("textarea");
    if (!element) return;
    if (activeId) {
      element.setAttribute("aria-controls", listId);
      element.setAttribute("aria-activedescendant", activeId);
      element.setAttribute("aria-autocomplete", "list");
    } else if (element.getAttribute("aria-controls") === listId) {
      element.removeAttribute("aria-controls");
      element.removeAttribute("aria-activedescendant");
    }
  }, [form, listId, activeId]);

  // The active option stays in view.
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const ids = useMemo(() => ({ workspaceId, place, conversationId, discussionId, parentCommentId }), [workspaceId, place, conversationId, discussionId, parentCommentId]);

  return <span ref={anchor} className="contents">
    {refused ? <p role="alert" className="m-0 mr-auto min-w-0 max-w-full text-[0.8125rem] leading-5 text-danger wrap-anywhere">{refused}</p> : null}
    {request ? <SlashActions ids={ids} timeZone={timeZone} request={request} text={text} quiet={Boolean(refused)} onRan={onRan} onDialogClosed={() => focusEnd(text)} /> : null}
    {(showList || showNoMatch) && placement ? createPortal(
      <div data-slash-menu="" style={placement} className="canopy-panel canopy-pop fixed z-50 flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface text-text-primary shadow-float">
        <p className="m-0 border-b border-border-subtle px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Commands</p>
        {showList ? <ul id={listId} role="listbox" aria-label="Slash commands" className="m-0 min-h-0 list-none overflow-y-auto p-1">
          {options.map((command, index) => <li
            key={command.name}
            id={`${listId}-${command.name}`}
            role="option"
            aria-selected={index === selected}
            onPointerDown={(event) => event.preventDefault()}
            onPointerMove={() => { if (index !== selected) setActive(index); }}
            onClick={() => complete(command)}
            className={`flex min-h-11 min-w-0 cursor-pointer flex-col justify-center gap-0.5 rounded-lg px-2.5 py-1.5 ${index === selected ? "bg-surface-active" : "hover:bg-surface-hover"}`}
          >
            <span className="min-w-0 truncate font-mono text-[0.8125rem] text-text-primary"><span className="font-semibold">/{command.name}</span>{command.args ? <span className="text-text-secondary"> {command.args}</span> : null}</span>
            <span className="min-w-0 truncate text-xs text-text-secondary">{command.description}</span>
          </li>)}
        </ul> : <p className="m-0 px-3 py-2.5 text-sm text-text-secondary">{unknownCommandText(query ?? "")}</p>}
        <p className="m-0 border-t border-border-subtle px-3 py-1.5 text-xs text-text-muted max-sm:hidden">↑↓ to move · Enter or Tab to choose · Esc to close</p>
      </div>,
      document.body,
    ) : null}
    {showList ? <span aria-live="polite" className="sr-only">{`${options.length} ${options.length === 1 ? "command" : "commands"}. ${usage(options[selected]!)}`}</span> : null}

  </span>;
}
