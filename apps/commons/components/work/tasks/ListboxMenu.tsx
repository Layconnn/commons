"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

// The menus of a task's fields (work FRD, FR-6; NFR-5): a button that opens
// a listbox, filterable when the list is long. Arrow keys move, Enter picks,
// Escape closes and gives focus back to the button. The parent can open it
// from a shortcut (S, P, A, D on a focused row) through menuRef. Options
// carry their words, so nothing is told by colour or icon alone.

export type MenuOption<T extends string> = {
  value: T;
  label: string;
  icon?: ReactNode;
  // Extra words the filter matches.
  keywords?: string;
  hint?: string;
};

export type ListboxMenuHandle = { open: () => void };

const triggerStyles = {
  // A compact chip in rows and the form's chip row.
  chip: "min-h-9 pointer-coarse:min-h-11 gap-1.5 rounded-sm border border-control-border bg-surface px-2.5 text-sm text-text-primary hover:bg-surface-hover",
  // A full-width field in the details rail.
  field: "min-h-9 pointer-coarse:min-h-11 w-full justify-between gap-2 rounded-lg px-2 text-sm text-text-primary hover:bg-surface-hover",
  // Just the icon and words, in dense rows.
  ghost: "min-h-9 pointer-coarse:min-h-11 gap-1.5 rounded-md px-1.5 text-sm text-text-secondary hover:bg-surface-hover hover:text-text-primary",
} as const;

export function ListboxMenu<T extends string>({
  label, value, options, onChange, trigger, filterPlaceholder, disabled = false, variant = "chip", footer, align = "start", emptyText = "No matches", menuRef, className = "", onQueryChange, multiple = false, isSelected, highlighted = false,
}: {
  // The accessible name of the button and the list ("Status of COM-42").
  label: string;
  value: T | null;
  options: MenuOption<T>[];
  onChange: (value: T) => void;
  trigger: ReactNode;
  // Shows a filter box with this placeholder.
  filterPlaceholder?: string;
  disabled?: boolean;
  variant?: keyof typeof triggerStyles;
  // Extra controls under the list (a date field).
  footer?: (close: () => void) => ReactNode;
  align?: "start" | "end";
  emptyText?: string;
  menuRef?: Ref<ListboxMenuHandle>;
  className?: string;
  // The server filters: the typed words go to the parent and options show as given.
  onQueryChange?: (query: string) => void;
  // Several values (filters): picking toggles one and keeps the list open.
  multiple?: boolean;
  isSelected?: (value: T) => boolean;
  // A filter in use: the button stands out (with its words saying why).
  highlighted?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const optionId = (index: number) => `${id}-option-${index}`;

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length || onQueryChange) return options;
    return options.filter((option) => {
      const haystack = `${option.label} ${option.keywords ?? ""} ${option.hint ?? ""}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  }, [options, query, onQueryChange]);

  const show = () => {
    if (disabled) return;
    setQuery("");
    onQueryChange?.("");
    setActive(Math.max(0, options.findIndex((option) => (isSelected ? isSelected(option.value) : option.value === value))));
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) document.getElementById(`${id}-button`)?.focus();
  };
  useImperativeHandle(menuRef, () => ({ open: show }));

  useEffect(() => {
    if (!open) return;
    (inputRef.current ?? listRef.current)?.focus();
    const outside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  const selected = (option: MenuOption<T>) => (isSelected ? isSelected(option.value) : option.value === value);
  const pick = (option: MenuOption<T> | undefined) => {
    if (!option) return;
    if (multiple) { onChange(option.value); return; }
    close();
    if (option.value !== value) onChange(option.value);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // The footer's own controls keep their keys; Escape still closes.
    if ((event.target as HTMLElement).closest("[data-menu-footer]")) {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      return;
    }
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(shown.length - 1, index + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); }
    else if (event.key === "Home") { event.preventDefault(); setActive(0); }
    else if (event.key === "End") { event.preventDefault(); setActive(Math.max(0, shown.length - 1)); }
    else if (event.key === "Enter" || (event.key === " " && !filterPlaceholder)) { event.preventDefault(); pick(shown[active]); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === "Tab") setOpen(false);
  };

  // Positioned only while open: a closed menu must not paint over menus and
  // dialogs opened from earlier parts of the page (headers animate in, which
  // gives them their own stacking context).
  return <div ref={rootRef} className={`${open ? "relative" : ""} inline-flex min-w-0 ${variant !== "ghost" ? "w-full" : ""} ${className}`}>
    <button
      id={`${id}-button`}
      type="button"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-label={label}
      disabled={disabled}
      onClick={() => (open ? close(false) : show())}
      onKeyDown={(event) => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); show(); } }}
      className={`inline-flex min-w-0 items-center rounded-sm focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60 ${triggerStyles[variant]} ${highlighted ? "!border-brand-link !bg-callout font-semibold" : ""}`}
    >
      <span className="flex min-w-0 items-center gap-1.5 truncate">{trigger}</span>
      {variant !== "ghost" ? <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-text-muted" /> : null}
    </button>
    {open ? <div
      className={`absolute top-full z-40 mt-1 w-[min(18rem,calc(100vw-2rem))] rounded-sm border border-control-border bg-surface p-1 shadow-float ${align === "end" ? "right-0" : "left-0"}`}
      onKeyDown={onKeyDown}
    >
      {filterPlaceholder ? <input
        ref={inputRef}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={shown[active] ? optionId(active) : undefined}
        aria-autocomplete="list"
        aria-label={`Filter: ${label}`}
        placeholder={filterPlaceholder}
        value={query}
        onChange={(event) => { setQuery(event.target.value); onQueryChange?.(event.target.value); setActive(0); }}
        className="mb-1 min-h-9 w-full rounded-lg border border-control-border bg-surface px-2.5 text-sm text-text-primary placeholder:text-text-muted !outline-none focus-visible:border-focus-ring"
      /> : null}
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={label}
        aria-multiselectable={multiple || undefined}
        tabIndex={filterPlaceholder ? -1 : 0}
        aria-activedescendant={!filterPlaceholder && shown[active] ? optionId(active) : undefined}
        className="m-0 max-h-64 list-none overflow-y-auto p-0 !outline-none"
      >
        {shown.map((option, index) => <li
          key={option.value}
          id={optionId(index)}
          role="option"
          aria-selected={selected(option)}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => setActive(index)}
          onClick={() => pick(option)}
          className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-sm pointer-coarse:min-h-11 px-2.5 text-sm text-text-primary ${index === active ? "bg-surface-hover" : ""}`}
        >
          {option.icon ? <span aria-hidden="true" className="grid min-w-4 shrink-0 place-items-center text-text-secondary">{option.icon}</span> : null}
          <span className="min-w-0 flex-1 truncate">{option.label}</span>
          {option.hint ? <span className="shrink-0 text-xs text-text-muted">{option.hint}</span> : null}
          {selected(option) ? <Check size={14} aria-hidden="true" className="shrink-0 text-brand-link" /> : null}
        </li>)}
        {!shown.length ? <li role="presentation" className="px-2.5 py-2 text-sm text-text-muted">{emptyText}</li> : null}
      </ul>
      {footer ? <div data-menu-footer="" className="mt-1 border-t border-border-subtle p-1.5">{footer(() => close())}</div> : null}
    </div> : null}
  </div>;
}
