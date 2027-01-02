"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { Download, FolderInput, LayoutTemplate, Link2, MoreHorizontal, RotateCcw, Share2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";

import type { PageMeta } from "@repo/validators/page";
import { timeAgo } from "@/components/activity/RecentActivity";
import { Modal } from "@/components/common/Modal";
import { ImportedFrom } from "@/components/imports/ImportedFrom";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { Button } from "@/components/ui/Button";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { StatusPill } from "@/components/ui/Canopy";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { usePageActions } from "@/hooks/usePage";
import { MAX_TITLE } from "@/lib/pages/limits";
import { ACCESS_LABELS, BADGE_COPY, pageTitleOrUntitled, UNTITLED } from "@/lib/pages/labels";

import { SaveTemplateDialog } from "./templates/SaveTemplateDialog";
import { IconPicker } from "./IconPicker";
import { MoveDialog } from "./MoveDialog";
import { pageError, pageHref } from "./pageUI";
import { SavePageButton } from "./SavePageButton";
import { ShareDialog } from "./ShareDialog";
import { AskScopeItem } from "@/components/intelligence/ask/AskScopeItem";
import { DraftDecisionAction } from "@/components/intelligence/draft/DraftDecisionAction";

// A page's header (knowledge FRD, F1, F4, FR-4 to FR-9): icon and title (one
// h1, edited in place by editors and saved as you pause), access, owner and
// last edit, the badges and actions other rows add (PageView passes them in),
// Share and access, Save, and the page menu (Copy link, Move to…, Move to
// trash and the rows' items). A trashed page says so, with Restore and
// Delete forever. Live: page.changed refetches the meta, so a title changed
// elsewhere shows here unless you are typing in it.
export type PageHeaderProps = {
  page: PageMeta;
  // Verification and other badges beside the title (PageView's header badges slot).
  badges?: ReactNode;
  // Buttons on the right (PageView's header actions slot).
  actions?: ReactNode;
  // For "Workspace: everyone in <workspace> can read and edit."
  workspaceName?: string;
};

const TITLE_SAVE_MS = 600;
// "Export as Markdown" for a page, "Export as CSV" for a database, for any
// reader (FR-74): the route answers with a file to save.
const exportHref = (page: Pick<PageMeta, "id" | "kind">) => `/api/pages/${page.id}/export?format=${page.kind === "DATABASE" ? "csv" : "md"}`;
const cleanTitle = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);

// The title, edited in place: one line, plain text, at most 200 characters.
function TitleField({ page }: { page: PageMeta }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { update } = usePageActions();
  const sent = useRef(page.title);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // A title changed elsewhere shows unless this member is typing in it.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (document.activeElement !== element && element.textContent !== page.title) element.textContent = page.title;
    if (document.activeElement !== element) sent.current = page.title;
  }, [page.title]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // A page opened from "New page" starts with its title focused (F1).
  useEffect(() => {
    if (typeof window === "undefined" || new URLSearchParams(window.location.search).get("focus") !== "title") return;
    ref.current?.focus();
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  const save = () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const value = cleanTitle(ref.current?.textContent ?? "");
    if (value === sent.current) return;
    sent.current = value;
    update.mutate({ pageId: page.id, title: value }, {
      onSuccess: () => setProblem(null),
      onError: (error) => setProblem(pageError(error, "Could not save the title. Please try again.")),
    });
  };
  const onInput = () => {
    const element = ref.current;
    if (!element) return;
    const text = element.textContent ?? "";
    if (text.length > MAX_TITLE) {
      element.textContent = text.slice(0, MAX_TITLE);
      const range = document.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      setProblem(`Keep the title under ${MAX_TITLE} characters.`);
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, TITLE_SAVE_MS);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); ref.current?.blur(); }
  };
  // Pasting keeps the words and drops the formatting and line breaks.
  const onPaste = (event: ClipboardEvent<HTMLSpanElement>) => {
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain").replace(/\s+/g, " ");
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    range.insertNode(document.createTextNode(text));
    range.collapse(false);
    onInput();
  };

  return <>
    <h1 className="type-canopy-title text-[2.125rem] wrap-anywhere sm:text-[2.875rem]">
      <span ref={ref} role="textbox" aria-label="Page title" aria-multiline="false" aria-invalid={Boolean(problem)} contentEditable suppressContentEditableWarning spellCheck
        data-placeholder={UNTITLED} onInput={onInput} onKeyDown={onKeyDown} onPaste={onPaste} onBlur={save}
        className="block min-w-[4ch] cursor-text rounded-md outline-none empty:before:pointer-events-none empty:before:text-text-muted empty:before:content-[attr(data-placeholder)] focus-visible:ring-2 focus-visible:ring-focus-ring/40" />
    </h1>
    {problem ? <p role="alert" className="mt-1 text-sm text-danger">{problem}</p> : null}
  </>;
}

export function PageHeader({ page, badges, actions, workspaceName = "the workspace" }: PageHeaderProps) {
  const router = useRouter();
  const guest = useViewerIsGuest();
  const pageActions = usePageActions();
  const [sharing, setSharing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [status, setStatus] = useState<{ text: string; undo?: boolean } | null>(null);
  const title = pageTitleOrUntitled(page.title);
  const canEdit = page.viewer.canEdit;
  const trashed = Boolean(page.archivedAt);
  const href = pageHref(page.workspaceId, page.id);
  const error = pageError(pageActions.trash.error ?? pageActions.restore.error ?? pageActions.update.error, "Could not change the page. Please try again.");

  const trash = () => {
    setStatus(null);
    pageActions.trash.mutate({ pageId: page.id }, { onSuccess: () => setStatus({ text: "Moved to the trash.", undo: true }) });
  };
  const restore = () => {
    setStatus(null);
    pageActions.restore.mutate({ pageId: page.id }, { onSuccess: () => setStatus({ text: "Restored." }) });
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${href}`);
      setStatus({ text: "Link copied." });
    } catch {
      setStatus({ text: "Could not copy the link. Copy it from the address bar." });
    }
  };

  return <header className="canopy-rise min-w-0">
    {trashed ? <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-sm border border-attention/40 bg-attention-soft px-4 py-3 text-sm text-attention-text">
      <Trash2 size={16} aria-hidden="true" className="shrink-0" />
      <p className="min-w-0 flex-1 font-medium">{BADGE_COPY.inTrash}: this page is in the trash{page.archivedAt ? <> since <time dateTime={new Date(page.archivedAt).toISOString()}>{timeAgo(page.archivedAt)}</time></> : null}.</p>
      {page.viewer.canTrash ? <Button variant="secondary" size="sm" onClick={restore} disabled={pageActions.restore.isPending}><RotateCcw size={14} aria-hidden="true" />Restore</Button> : null}
      {page.viewer.canManage ? <Button variant="ghost" size="sm" onClick={() => setPurging(true)}>Delete forever</Button> : null}
    </div> : null}

    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 flex-[1_1_24rem]">
        <div className={page.icon ? "mb-2" : "mb-1"}>
          <IconPicker icon={page.icon} pageTitle={title} disabled={!canEdit} onChange={(icon) => pageActions.update.mutate({ pageId: page.id, icon })} />
        </div>
        {canEdit ? <TitleField page={page} />
          : <h1 className={`type-canopy-title text-[2.125rem] wrap-anywhere sm:text-[2.875rem] ${page.title.trim() ? "" : "text-text-muted"}`}>{title}</h1>}
        <div className={`mt-3 text-sm text-text-muted ${metaLine}`}>
          <StatusPill tone="neutral">{guest ? page.viewer.canComment ? "Read and comment" : "Read only" : ACCESS_LABELS[page.access]}</StatusPill>
          {page.isTemplate ? <StatusPill tone="neutral">{BADGE_COPY.template}</StatusPill> : null}
          {trashed ? <StatusPill tone="attention">{BADGE_COPY.inTrash}</StatusPill> : null}
          {badges}
          {/* H7 slots (page header): enterprise rows fill their own component's body. */}
          {guest ? null : <ImportedFrom workspaceId={page.workspaceId} target={{ pageId: page.id }} />}
          {/* /H7 slots */}
          {page.owner ? <span>Owner <span className="font-medium text-text-secondary">{page.owner.label}</span></span> : page.access !== "PRIVATE" ? <StatusPill tone="attention">{BADGE_COPY.needsOwner}</StatusPill> : null}
          {page.lastEditedAt ? <span className={metaDot}>Edited {page.lastEditedLabel ? `by ${page.lastEditedLabel} ` : ""}<time dateTime={new Date(page.lastEditedAt).toISOString()}>{timeAgo(page.lastEditedAt)}</time></span> : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {actions}
        {guest ? <Button variant="secondary" size="sm" onClick={() => void copyLink()}><Link2 size={14} aria-hidden="true" />Copy link</Button> : <>
        <Button variant="secondary" size="sm" onClick={() => setSharing(true)}><Share2 size={14} aria-hidden="true" />Share</Button>
        <SavePageButton workspaceId={page.workspaceId} pageId={page.id} />
        <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
          <Menu.Trigger asChild>
            <button type="button" aria-label="Page menu" title="Page menu" className="grid size-9 pointer-coarse:size-11 place-items-center rounded-sm text-text-secondary transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"><MoreHorizontal size={16} aria-hidden="true" /></button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner className="z-50">
              <Menu.Content unstyled className={`${floatPanelClasses} min-w-52 p-1`}>
                <Menu.Item value="copy" onSelect={() => void copyLink()} unstyled className={`${menuItemClasses} cursor-pointer`}><Link2 size={15} aria-hidden="true" /> Copy link</Menu.Item>
                <Menu.Item value="share" onSelect={() => setSharing(true)} unstyled className={`${menuItemClasses} cursor-pointer`}><Share2 size={15} aria-hidden="true" /> Share and access</Menu.Item>
                {canEdit && !page.databaseId && !page.isTemplate ? <Menu.Item value="move" onSelect={() => setMoving(true)} unstyled className={`${menuItemClasses} cursor-pointer`}><FolderInput size={15} aria-hidden="true" /> Move to…</Menu.Item> : null}
                {/* H4 slots (page menu): knowledge rows replace their own placeholder with one line. */}
                {!page.isTemplate && !page.databaseId ? <Menu.Item value="template" onSelect={() => setSavingTemplate(true)} unstyled className={`${menuItemClasses} cursor-pointer`}><LayoutTemplate size={15} aria-hidden="true" /> Save as template</Menu.Item> : null}
                <Menu.Item value="export" asChild unstyled className={`${menuItemClasses} cursor-pointer`}><a href={exportHref(page)} download><Download size={15} aria-hidden="true" /> {page.kind === "DATABASE" ? "Export as CSV" : "Export as Markdown"}</a></Menu.Item>{/* H4 row 12 */}
                {/* /H4 slots */}
                {/* H6 slots (page menu): intelligence rows fill their own component's body. */}
                {!page.isTemplate ? <AskScopeItem workspaceId={page.workspaceId} kind="page" id={page.id} label={page.title} variant="menu" /> : null}
                {!page.isTemplate && page.kind !== "DATABASE" ? <DraftDecisionAction workspaceId={page.workspaceId} source={{ kind: "page", id: page.id }} variant="menu" /> : null}
                {/* /H6 slots */}
                {page.viewer.canTrash && !trashed ? <Menu.Item value="trash" onSelect={trash} unstyled className={`${menuItemClasses} cursor-pointer text-danger`}><Trash2 size={15} aria-hidden="true" /> Move to trash</Menu.Item> : null}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
        </>}
      </div>
    </div>

    {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    <div role="status" className="mt-3 flex items-center gap-3 text-sm text-text-secondary empty:hidden">
      {status ? <>
        <span>{status.text}</span>
        {status.undo ? <button type="button" onClick={restore} className="font-semibold text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">Undo</button> : null}
      </> : null}
    </div>

    {savingTemplate ? <SaveTemplateDialog page={page} onClose={() => setSavingTemplate(false)} /> : null}
    {sharing ? <ShareDialog page={page} workspaceName={workspaceName} onClose={() => setSharing(false)} /> : null}
    {moving ? <MoveDialog page={{ id: page.id, workspaceId: page.workspaceId, title: page.title, access: page.access, parentId: page.parentId }} onClose={() => setMoving(false)} onMoved={() => setStatus({ text: "Moved." })} /> : null}
    {purging ? <Modal title="Delete forever?" description={`“${title}” and the pages inside it, their history and comments will be deleted. This can’t be undone.`} onClose={() => { setPurging(false); pageActions.purge.reset(); }} busy={pageActions.purge.isPending} initialFocus="[data-cancel]">
      {pageActions.purge.error ? <p role="alert" className="mb-3 text-sm text-danger">{pageError(pageActions.purge.error, "Could not delete the page.")}</p> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" data-cancel onClick={() => { setPurging(false); pageActions.purge.reset(); }} disabled={pageActions.purge.isPending}>Cancel</Button>
        <Button variant="danger" disabled={pageActions.purge.isPending}
          onClick={() => pageActions.purge.mutate({ pageId: page.id }, { onSuccess: () => router.push(`/workspace/${page.workspaceId}/pages?filter=trash`) })}>
          {pageActions.purge.isPending ? "Deleting..." : "Delete forever"}
        </Button>
      </div>
    </Modal> : null}
  </header>;
}
