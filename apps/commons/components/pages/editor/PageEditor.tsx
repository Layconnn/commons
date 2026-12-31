"use client";

import type { DocSession } from "@repo/validators/page-doc";
import type { PageMeta } from "@repo/validators/page";
import { allowedFileType, FILE_LIMITS, isImageType } from "@repo/validators/files";
import { EditorContent, EditorContext, useEditor, useEditorState } from "@tiptap/react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as Y from "yjs";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useDocChannel } from "@/components/live/LiveProvider";
import { useAttachmentConfig } from "@/hooks/useAttachments";
import { editorExtensions } from "@/lib/pages/editor/extensions";
import { blockFlashKey, currentBlock } from "@/lib/pages/editor/blocks";
import type { SlashContext } from "@/lib/pages/editor/slash-items";
import { SuggestionHub } from "@/lib/pages/editor/suggestions";
import { ERROR_COPY, SAVE_STATE_COPY } from "@/lib/pages/labels";
import { pageAwareness } from "@/lib/pages/sync/awareness";
import { DocProvider } from "@/lib/pages/sync/provider";
import type { DocChannelMessage } from "@/lib/pages/sync/transport";
import { trpc } from "@/lib/trpc/api-client";
import { BlockHandle } from "./BlockHandle";
import { PageEditorContext, type PageEditorContextValue } from "./context";
import { FormatBar } from "./FormatBar";
import { LinkPicker } from "./LinkPicker";
import { MentionPicker } from "./MentionPicker";
import { SaveState } from "./SaveState";
import { SlashMenu } from "./SlashMenu";
import { TableTools } from "./TableTools";
import "./page-editor.css";

// The block editor (knowledge FRD, FR-13 to FR-22): Tiptap with Collaboration on
// the page's Yjs document (lib/pages/sync/provider.ts), read-only for readers.
//
// The session (state, seq, whether the viewer edits, the relay key) is read
// once per open; DocProvider saves edits and brings others' changes (the
// page channel through row 9's live relay, or polling), so this editor never
// refetches the page's content. page.content notices refresh the page meta
// around it. A change the server can't follow loads the page again.
export type PageEditorProps = { page: PageMeta };

const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";
const FILE_ACCEPT = ".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.csv,.md,.json,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp";

type Uploader = (files: File[], at: number | null, kind?: "image" | "file") => void;

// What the editor's extensions and the provider call back into, kept current
// by effects (they are created once per open, before the first render).
class EditorBridge {
  channel: ReturnType<typeof useDocChannel> | null = null;
  reload: () => void = () => undefined;
  upload: Uploader = () => undefined;
  announce: (message: string) => void = () => undefined;
  openBlockMenu: () => void = () => undefined;

  update(next: Partial<Pick<EditorBridge, "channel" | "reload" | "upload" | "announce" | "openBlockMenu">>) {
    Object.assign(this, next);
  }
}

function putFile(url: string, headers: Record<string, string>, file: File) {
  return fetch(url, { method: "PUT", headers, body: file }).then((response) => {
    if (!response.ok) throw new Error(`Upload failed (${response.status}).`);
  });
}

export function PageEditor({ page }: PageEditorProps) {
  const [generation, setGeneration] = useState(0);
  const session = trpc.pageDoc.session.useQuery({ pageId: page.id }, {
    staleTime: Infinity, gcTime: 0, retry: 1, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const reload = useCallback(async () => {
    await session.refetch();
    setGeneration((value) => value + 1);
  }, [session]);

  if (session.data) return <LoadedEditor key={generation} page={page} session={session.data} onReload={reload} />;
  if (session.error) {
    const code = session.error.data?.code;
    if (code === "NOT_FOUND") return <p className="text-sm text-text-secondary">{ERROR_COPY.lostAccess}</p>;
    return <ErrorState title="This page's content could not be loaded" description="Please try again in a moment." onRetry={() => void session.refetch()} retrying={session.isFetching} />;
  }
  return <LoadingState label="Loading the page…" />;
}

function LoadedEditor({ page, session, onReload }: { page: PageMeta; session: DocSession; onReload: () => Promise<void> }) {
  const utils = trpc.useUtils();
  const helpId = useId();
  const live = session.transport !== "poll";
  const channel = useDocChannel(live ? page.id : null);

  const [{ hub, provider, bridge, extensions }] = useState(() => {
    const bridge = new EditorBridge();
    const doc = new Y.Doc();
    const hub = new SuggestionHub();
    const provider = new DocProvider({
      session,
      doc,
      push: (input) => utils.client.pageDoc.push.mutate(input),
      pull: (after) => utils.client.pageDoc.pull.query({ pageId: session.pageId, after }),
      channel: live ? {
        get ready() { return bridge.channel?.ready ?? false; },
        publish: (name: string, data: string) => bridge.channel?.publish(name, data) ?? Promise.resolve(false),
        subscribe: (listener: (message: DocChannelMessage) => void) => bridge.channel?.subscribe(listener) ?? (() => undefined),
      } : null,
      // Others on the page (row 9's awareness): edits relay to them and go out sooner.
      othersPresent: () => pageAwareness(page.id).othersPresent(),
      onReload: () => bridge.reload(),
    });
    const extensions = editorExtensions({
      workspaceId: page.workspaceId,
      pageId: page.id,
      editable: session.canEdit,
      doc,
      suggestions: hub,
      onFiles: (files, at) => bridge.upload(files, at),
      announce: (message) => bridge.announce(message),
      openBlockMenu: () => bridge.openBlockMenu(),
    });
    return { hub, provider, bridge, extensions };
  });
  useEffect(() => { bridge.update({ channel, reload: () => { void onReload(); } }); });
  // The page channel became ready: announce this tab to the others at once
  // (what went out on joining may have been sent before the channel was there).
  useEffect(() => { if (channel.ready) pageAwareness(page.id).announce(); }, [channel.ready, page.id]);

  const blockMenuRef = useRef<(() => void) | null>(null);
  const saveState = useSyncExternalStore((notify) => provider.onState(notify), () => provider.state, () => "saved" as const);
  const [announcement, setAnnouncement] = useState("");
  const announce = useCallback((message: string) => {
    setAnnouncement("");
    window.setTimeout(() => setAnnouncement(message), 50);
  }, []);
  useEffect(() => { bridge.update({ announce, openBlockMenu: () => blockMenuRef.current?.() }); }, [bridge, announce]);
  const [notice, setNotice] = useState<string | null>(null);
  const [promptAltFor, setPromptAltFor] = useState<string | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const pickKind = useRef<"image" | "file">("image");
  const uploads = useAttachmentConfig();
  const uploadsOn = Boolean(uploads.data?.enabled);
  // A refused change (too large) keeps the editor open so it can be fixed;
  // losing edit access, or a reload, closes it.
  const editable = session.canEdit && page.viewer.canEdit && !page.archivedAt && !(saveState === "refused" && provider.isClosed);

  const editor = useEditor({
    extensions,
    editable,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Page content",
        "aria-describedby": helpId,
        class: "page-prose",
        spellcheck: "true",
      },
    },
    onBlur: () => { void provider.flush(); },
  }, []);

  useEffect(() => {
    provider.start();
    return () => provider.stop();
  }, [provider]);

  useEffect(() => {
    if (editor && editor.isEditable !== editable) editor.setEditable(editable);
    editor?.view.dom.setAttribute("aria-readonly", String(!editable));
  }, [editor, editable]);

  // Going offline and refusals are said politely (NFR-4).
  useEffect(() => provider.onState((state) => {
    if (state === "offline") announce(SAVE_STATE_COPY.offline);
    if (state === "refused") announce(provider.problem ?? SAVE_STATE_COPY.refused);
  }), [provider, announce]);

  // Closing with unsaved changes asks first (FR-20).
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!provider.hasUnsaved()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [provider]);

  // Block links (FR-22): #b-<id> scrolls to the block and highlights it briefly.
  useEffect(() => {
    if (!editor) return;
    let timer: number | undefined;
    const go = (attempt = 0) => {
      const match = /^#b-([a-z0-9]+)$/i.exec(window.location.hash);
      if (!match) return;
      const element = editor.view.dom.querySelector<HTMLElement>(`[data-block-id="${match[1]}"]`);
      if (!element) {
        if (attempt < 10) timer = window.setTimeout(() => go(attempt + 1), 300);
        return;
      }
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      element.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
      // A decoration, so ProseMirror keeps the highlight while it redraws.
      editor.view.dispatch(editor.state.tr.setMeta(blockFlashKey, match[1]));
      timer = window.setTimeout(() => { if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(blockFlashKey, null)); }, 2400);
    };
    go();
    const onHash = () => go();
    window.addEventListener("hashchange", onHash);
    return () => { window.removeEventListener("hashchange", onHash); window.clearTimeout(timer); };
  }, [editor]);

  // Uploads for pasted, dropped and picked files (FR-19): checked here, sent
  // straight to storage, claimed for the page, then inserted.
  useEffect(() => {
    bridge.update({ upload: (files, at, kind) => {
      if (!editor) return;
      if (!uploadsOn) { setNotice("File uploads are not switched on in this workspace."); return; }
      for (const file of files) {
        const type = allowedFileType(file.name || "pasted-image.png");
        if (!type) { setNotice(`${file.name || "That file"} can't be added: this type of file isn't allowed.`); continue; }
        if (file.size > FILE_LIMITS.maxFileBytes) { setNotice(`${file.name} is over 10 MB.`); continue; }
        if (!file.size) { setNotice(`${file.name} is empty.`); continue; }
        const fileName = file.name || `pasted-image-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
        const asImage = isImageType(type.contentType) && kind !== "file";
        setNotice(`Uploading ${fileName}…`);
        void (async () => {
          try {
            const upload = await utils.client.attachment.createUpload.mutate({ workspaceId: page.workspaceId, fileName, size: file.size });
            await putFile(upload.uploadUrl, upload.headers, file);
            const attachment = await utils.client.attachment.attachToPage.mutate({ pageId: page.id, attachmentId: upload.attachmentId });
            const node = asImage
              ? { type: "image", attrs: { src: `/api/files/${attachment.id}`, attachmentId: attachment.id, alt: null, decorative: false, caption: null } }
              : { type: "fileBlock", attrs: { attachmentId: attachment.id } };
            const position = at !== null && at <= editor.state.doc.content.size ? at : editor.state.selection.to;
            editor.chain().focus().insertContentAt(position, node).run();
            if (asImage) setPromptAltFor(attachment.id);
            setNotice(null);
            announce(asImage ? `${fileName} added. Describe the image.` : `${fileName} added`);
            void utils.attachment.forPage.invalidate({ pageId: page.id });
          } catch (error) {
            const message = error instanceof Error && /1 GB|not switched on|isn't allowed|cannot be attached|no longer available|did not finish|could not be read/.test(error.message) ? error.message : "Upload failed. Try again.";
            setNotice(`${fileName}: ${message}`);
          }
        })();
      }
    } });
  }, [bridge, editor, uploadsOn, utils, page.workspaceId, page.id, announce]);

  const slashContext = useMemo<SlashContext>(() => ({
    workspaceId: page.workspaceId,
    pageId: page.id,
    pickDecision: () => hub.pickNextLink("decision"),
    pickFile: (kind) => {
      pickKind.current = kind;
      if (!filePicker.current) return;
      filePicker.current.accept = kind === "image" ? IMAGE_ACCEPT : FILE_ACCEPT;
      filePicker.current.click();
    },
  }), [page.workspaceId, page.id, hub]);

  const selection = useEditorState({
    editor,
    selector: ({ editor: instance }) => {
      if (!instance) return { blockId: null, quote: "", isEmpty: true };
      const { from, to, empty } = instance.state.selection;
      const block = currentBlock(instance.state);
      return {
        blockId: (block?.node.attrs.blockId as string | null) ?? null,
        quote: empty ? "" : instance.state.doc.textBetween(from, to, " ").slice(0, 300),
        isEmpty: instance.isEmpty,
      };
    },
  });

  const context = useMemo<PageEditorContextValue>(() => ({
    workspaceId: page.workspaceId,
    pageId: page.id,
    isPrivate: page.access === "PRIVATE",
    editable,
    promptAltFor,
    clearAltPrompt: () => setPromptAltFor(null),
    announce,
  }), [page.workspaceId, page.id, page.access, editable, promptAltFor, announce]);

  const readOnlyNote = !session.canEdit || !page.viewer.canEdit
    ? "You can read this page. Its owner and page editors can change it."
    : page.archivedAt ? "This page is in the trash. Restore it to edit." : null;

  return <div className="page-editor relative min-w-0">
    <div className="mb-4 flex min-h-6 min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
      {readOnlyNote ? <p className="text-text-muted">{readOnlyNote}</p> : <span />}
      {session.canEdit && page.viewer.canEdit ? <SaveState state={saveState} problem={provider.problem} onRetry={() => provider.retry()} /> : null}
    </div>
    {notice ? <p className="mb-3 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-[0.8125rem] text-text-secondary">{notice}
      <button type="button" onClick={() => setNotice(null)} className="ml-2 font-medium text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">Dismiss</button>
    </p> : null}
    <EditorContext.Provider value={{ editor }}>
      <PageEditorContext.Provider value={context}>
        <div className="page-editor-body relative min-w-0">
          {editor ? null : <div aria-hidden="true" className="h-40 animate-pulse rounded-xl bg-surface-subtle motion-reduce:animate-none" />}
          <EditorContent editor={editor} />
          {editor && !editable && selection?.isEmpty ? <p className="text-sm text-text-muted">This page is empty.</p> : null}
          {editor ? <>
            <FormatBar workspaceId={page.workspaceId} pageId={page.id} blockId={selection?.blockId ?? null} quote={selection?.quote ?? ""} isPrivate={page.access === "PRIVATE"} />
            <BlockHandle workspaceId={page.workspaceId} pageId={page.id} isPrivate={page.access === "PRIVATE"} openRef={blockMenuRef} />
            <TableTools />
          </> : null}
        </div>
        <SlashMenu hub={hub} context={slashContext} uploads={uploadsOn && editable} />
        <MentionPicker hub={hub} workspaceId={page.workspaceId} />
        <LinkPicker hub={hub} workspaceId={page.workspaceId} pageId={page.id} canCreate={editable} onError={setNotice} />
      </PageEditorContext.Provider>
    </EditorContext.Provider>
    <input
      ref={filePicker}
      type="file"
      hidden
      multiple
      onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        if (files.length) bridge.upload(files, null, pickKind.current);
      }}
    />
    <p id={helpId} className="sr-only">Press / for blocks, @ to mention someone, [[ to link a page. Control or Command plus / opens the current block&apos;s actions; Alt+Shift+Up or Down moves it.</p>
    <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
  </div>;
}
