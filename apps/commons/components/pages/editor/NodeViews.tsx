"use client";

import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { FileText, ImageOff, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes } from "@/hooks/useAttachments";
import { ERROR_COPY } from "@/lib/pages/labels";
import { trpc } from "@/lib/trpc/api-client";
import { AltTextDialog, type ImageText } from "./AltTextDialog";
import { usePageEditor } from "./context";

// Node views for the page's own blocks (knowledge FRD, FR-13, FR-19; TDD,
// Client): callout, code block with its language label, image with alt
// text and caption, and the file card. Each carries its block id on the
// outer element so block links (#b-<id>) and the block handle find it.

const blockIdOf = (props: ReactNodeViewProps) => (props.node.attrs.blockId as string | null) ?? undefined;

export const CALLOUT_EMOJIS = ["💡", "📌", "⚠️", "✅", "❗", "ℹ️", "🗓️", "🔥"] as const;

export function CalloutView(props: ReactNodeViewProps) {
  const { editable } = usePageEditor();
  const [open, setOpen] = useState(false);
  const emoji = (props.node.attrs.emoji as string | null) ?? "💡";
  return <NodeViewWrapper data-block-id={blockIdOf(props)} data-type="callout" className="page-callout">
    <span contentEditable={false} className="page-callout-icon">
      {editable ? <button
        type="button"
        aria-label={`Callout icon ${emoji}. Change`}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((value) => !value)}
        className="grid size-7 place-items-center rounded-md text-lg hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"
      >{emoji}</button> : <span aria-hidden="true" className="grid size-7 place-items-center text-lg">{emoji}</span>}
      {open ? <span role="group" aria-label="Callout icons" className="absolute left-0 top-9 z-20 flex gap-1 rounded-lg border border-border bg-surface p-1 shadow-float">
        {CALLOUT_EMOJIS.map((choice) => <button
          key={choice}
          type="button"
          aria-label={choice}
          aria-pressed={choice === emoji}
          onClick={() => { props.updateAttributes({ emoji: choice }); setOpen(false); }}
          className="grid size-8 place-items-center rounded-md text-lg hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring aria-pressed:bg-surface-active"
        >{choice}</button>)}
      </span> : null}
    </span>
    <NodeViewContent className="page-callout-body min-w-0 flex-1" />
  </NodeViewWrapper>;
}

export const CODE_LANGUAGES = [
  ["", "Plain text"], ["bash", "Bash"], ["css", "CSS"], ["go", "Go"], ["html", "HTML"], ["java", "Java"],
  ["javascript", "JavaScript"], ["json", "JSON"], ["kotlin", "Kotlin"], ["markdown", "Markdown"], ["python", "Python"],
  ["ruby", "Ruby"], ["rust", "Rust"], ["sql", "SQL"], ["swift", "Swift"], ["typescript", "TypeScript"], ["yaml", "YAML"],
] as const;

export const codeLanguageLabel = (language: string | null | undefined) =>
  CODE_LANGUAGES.find(([value]) => value === (language ?? ""))?.[1] ?? (language || "Plain text");

export function CodeBlockView(props: ReactNodeViewProps) {
  const { editable } = usePageEditor();
  const language = (props.node.attrs.language as string | null) ?? "";
  const known = CODE_LANGUAGES.some(([value]) => value === language);
  return <NodeViewWrapper data-block-id={blockIdOf(props)} className="page-code">
    <div contentEditable={false} className="page-code-bar">
      {editable ? <select
        aria-label="Code language"
        value={language}
        onChange={(event) => props.updateAttributes({ language: event.target.value || null })}
        className="min-h-7 rounded-md border border-border-subtle bg-surface px-2 py-0.5 text-xs text-text-secondary"
      >
        {CODE_LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        {!known ? <option value={language}>{language}</option> : null}
      </select> : <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-muted">{codeLanguageLabel(language)}</span>}
    </div>
    <pre spellCheck={false}><NodeViewContent<"code"> as="code" /></pre>
  </NodeViewWrapper>;
}

// The page's files (FR-19). Another editor's new file block can name a file
// this tab hasn't listed yet: the list refetches once for it.
function usePageFile(pageId: string, attachmentId: string | null) {
  const files = trpc.attachment.forPage.useQuery({ pageId }, { enabled: Boolean(pageId && attachmentId), staleTime: 60_000, retry: false });
  const file = attachmentId ? files.data?.find((item) => item.id === attachmentId) ?? null : null;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!attachmentId || file || files.isFetching || !files.data || asked.current === attachmentId) return;
    asked.current = attachmentId;
    void files.refetch();
  }, [attachmentId, file, files]);
  return { file, loading: files.isLoading };
}

export function ImageView(props: ReactNodeViewProps) {
  const { editable, promptAltFor, clearAltPrompt } = usePageEditor();
  const attrs = props.node.attrs as { attachmentId: string | null; alt: string | null; decorative: boolean; caption: string | null; src: string | null };
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const prompted = Boolean(attrs.attachmentId && promptAltFor === attrs.attachmentId);
  const open = editable && (editing || prompted);
  const close = () => { setEditing(false); if (prompted) clearAltPrompt(); };
  const missingAlt = !attrs.decorative && !attrs.alt?.trim();

  return <NodeViewWrapper data-block-id={blockIdOf(props)} className={`page-image ${props.selected ? "is-selected" : ""}`}>
    <figure contentEditable={false} className="m-0">
      {attrs.attachmentId && !failed
        // eslint-disable-next-line @next/next/no-img-element -- a checked, signed redirect, not an optimizable static image
        ? <img
        src={`/api/files/${encodeURIComponent(attrs.attachmentId)}`}
        alt={attrs.decorative ? "" : attrs.alt ?? ""}
        loading="lazy"
        draggable={false}
        onError={() => setFailed(true)}
        className="block max-h-[36rem] w-auto max-w-full rounded-lg border border-border-subtle"
      /> : <div className="flex min-h-24 items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-surface-subtle px-4 text-sm text-text-muted">
        <ImageOff size={16} aria-hidden="true" />{attrs.attachmentId ? ERROR_COPY.fileUnavailable : "Images from other sites aren’t shown. Upload the image instead."}
      </div>}
      {attrs.caption ? <figcaption className="mt-2 text-center text-[0.8125rem] text-text-muted">{attrs.caption}</figcaption> : null}
      {editable ? <div className="page-image-tools">
        <button type="button" onClick={() => setEditing(true)} className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium text-text-secondary shadow-card hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
          {missingAlt ? "Add alt text" : "Alt text and caption"}
        </button>
      </div> : null}
      {editable && missingAlt ? <p className="mt-1.5 text-xs text-text-muted">No alt text yet. People using a screen reader won&apos;t know what this shows.</p> : null}
    </figure>
    {open ? <AltTextDialog
      initial={{ alt: attrs.alt, decorative: Boolean(attrs.decorative), caption: attrs.caption }}
      onClose={close}
      onSave={(value: ImageText) => { props.updateAttributes(value); close(); }}
    /> : null}
  </NodeViewWrapper>;
}

export function FileBlockView(props: ReactNodeViewProps) {
  const { pageId } = usePageEditor();
  const attachmentId = (props.node.attrs.attachmentId as string | null) ?? null;
  const { file, loading } = usePageFile(pageId, attachmentId);
  return <NodeViewWrapper data-block-id={blockIdOf(props)} className={`page-file ${props.selected ? "is-selected" : ""}`}>
    <div contentEditable={false} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-3 shadow-card">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-subtle text-text-secondary"><FileText size={18} /></span>
      {file ? <>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-text-primary">{file.fileName}</span>
          <span className="block text-xs text-text-muted">{formatBytes(file.size)}</span>
        </span>
        <a
          href={`/api/files/${encodeURIComponent(file.id)}?download=1`}
          aria-label={`Download ${file.fileName}`}
          className="grid size-9 shrink-0 place-items-center rounded-lg text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
        ><Download size={16} aria-hidden="true" /></a>
      </> : <span className="text-sm text-text-muted">{loading ? "Loading file…" : ERROR_COPY.fileUnavailable}</span>}
    </div>
  </NodeViewWrapper>;
}
