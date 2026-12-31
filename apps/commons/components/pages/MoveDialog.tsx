"use client";

import { CornerDownRight, FileText } from "lucide-react";
import { useId, useMemo, useState, type KeyboardEvent } from "react";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useDebounced } from "@/hooks/useDebounced";
import { usePageActions, usePageList } from "@/hooks/usePage";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { fieldClasses, pageError } from "./pageUI";

// Move to… (knowledge FRD, F2, FR-3): the keyboard path for moving a page. A
// searchable list of pages the member can put it under, and the top level.
// Private pages move only among their creator's private pages, shared ones
// only among shared pages. The server refuses a move inside the page itself
// or deeper than 10 levels, with its own words.
export type MovablePage = { id: string; workspaceId: string; title: string; access: "WORKSPACE" | "LOCKED" | "PRIVATE"; parentId: string | null };

type Option = { id: string | null; label: string; icon: string | null; hint: string | null };

export function MoveDialog({ page, onClose, onMoved }: { page: MovablePage; onClose: () => void; onMoved?: () => void }) {
  const ids = { input: useId(), list: useId() };
  const [text, setText] = useState("");
  const query = useDebounced(text.trim(), 200);
  const isPrivate = page.access === "PRIVATE";
  const list = usePageList(page.workspaceId, isPrivate ? "mine" : "all", "title", query);
  const { move } = usePageActions();
  const [active, setActive] = useState(0);

  const options = useMemo<Option[]>(() => {
    const top: Option = { id: null, label: isPrivate ? "Top of Private" : "Top of Pages", icon: null, hint: "Top level" };
    const pages = (list.data?.pages.flatMap((result) => result.items) ?? [])
      .filter((item) => item.id !== page.id && !item.databaseId && item.kind === "DOC" && !item.isTemplate && (item.access === "PRIVATE") === isPrivate)
      .map((item) => ({ id: item.id, label: pageTitleOrUntitled(item.title), icon: item.icon, hint: item.location }));
    return [...(query ? [] : [top]), ...pages];
  }, [list.data, page.id, isPrivate, query]);
  const current = Math.min(active, Math.max(options.length - 1, 0));
  const error = pageError(move.error, "Could not move the page. Please try again.");

  const choose = (option: Option | undefined) => {
    if (!option || move.isPending) return;
    if (option.id === page.parentId) { onClose(); return; }
    move.mutate({ pageId: page.id, parentId: option.id }, { onSuccess: () => { onMoved?.(); onClose(); } });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setActive(Math.min(current + 1, options.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive(Math.max(current - 1, 0)); }
    else if (event.key === "Home") { event.preventDefault(); setActive(0); }
    else if (event.key === "End") { event.preventDefault(); setActive(options.length - 1); }
    else if (event.key === "Enter") { event.preventDefault(); choose(options[current]); }
  };
  const optionId = (index: number) => `${ids.list}-${index}`;

  return <Modal title="Move to…" description={`Choose where “${pageTitleOrUntitled(page.title)}” goes. Pages inside it move with it.`} onClose={onClose} busy={move.isPending}>
    <div className="space-y-3">
      <label htmlFor={ids.input} className="sr-only">Search pages</label>
      <input id={ids.input} role="combobox" aria-expanded="true" aria-controls={ids.list} aria-autocomplete="list" aria-activedescendant={options.length ? optionId(current) : undefined}
        value={text} onChange={(event) => { setText(event.target.value); setActive(0); move.reset(); }} onKeyDown={onKeyDown}
        placeholder="Search pages by title" autoComplete="off" className={fieldClasses} />
      <ul id={ids.list} role="listbox" aria-label="Destinations" className="max-h-[min(20rem,50dvh)] overflow-y-auto rounded-[10px] border border-border-subtle">
        {options.map((option, index) => <li key={option.id ?? "top"} id={optionId(index)} role="option" aria-selected={index === current}
          onMouseEnter={() => setActive(index)} onClick={() => choose(option)}
          className={`flex min-h-11 cursor-pointer items-center gap-2.5 border-t border-border-subtle px-3 text-sm first:border-t-0 ${index === current ? "bg-surface-hover text-text-primary" : "text-text-secondary"}`}>
          {option.id === null ? <CornerDownRight size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
            : option.icon ? <span aria-hidden="true" className="w-4 shrink-0 text-center">{option.icon}</span> : <FileText size={15} aria-hidden="true" className="shrink-0 text-text-muted" />}
          <span className="min-w-0 flex-1 truncate font-medium text-text-primary">{option.label}</span>
          {option.hint ? <span className="max-w-[40%] shrink-0 truncate text-xs text-text-muted">{option.id === null ? option.hint : `in ${option.hint}`}</span> : null}
          {option.id === page.parentId ? <span className="shrink-0 text-xs text-text-muted">(current)</span> : null}
        </li>)}
        {list.data && !options.length ? <li className="px-3 py-3 text-sm text-text-muted">No pages match “{text.trim()}”.</li> : null}
        {!list.data ? <li className="px-3 py-3 text-sm text-text-muted">Loading pages…</li> : null}
      </ul>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex justify-end gap-2 border-t border-border-subtle pt-4">
        <Button variant="ghost" onClick={onClose} disabled={move.isPending}>Cancel</Button>
        <Button variant="primary" onClick={() => choose(options[current])} disabled={move.isPending || !options.length}>{move.isPending ? "Moving..." : "Move here"}</Button>
      </div>
    </div>
  </Modal>;
}
