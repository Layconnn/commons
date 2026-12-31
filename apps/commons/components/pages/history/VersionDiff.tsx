"use client";

import type { VersionDiff as VersionDiffData, VersionDiffBlock } from "@repo/validators/page-history";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { blockTypeLabel, diffSummary } from "@/lib/pages/diff";
import { wordDiff } from "@/lib/word-diff";

// Compare with current (knowledge FRD, F10, FR-41): the blocks that differ
// between the version and the page as it is now, each marked Added, Removed or
// Changed in words (never colour alone), with the words that changed inside a
// changed block struck through or underlined (the edit history styles).

const CHANGE: Record<VersionDiffBlock["change"], { label: string; tone: StatusTone }> = {
  added: { label: "Added", tone: "decided" },
  removed: { label: "Removed", tone: "attention" },
  changed: { label: "Changed", tone: "proposal" },
};

function Words({ words }: { words: VersionDiffBlock["words"] }) {
  return <>{words.map((part, index) =>
    part.type === "same" ? <span key={index}>{part.text}</span>
      : part.type === "removed" ? <del key={index} className="history-removed"><span className="sr-only">removed: </span>{part.text}</del>
      : <ins key={index} className="history-added"><span className="sr-only">added: </span>{part.text}</ins>,
  )}</>;
}

function TitleChange({ before, after }: { before: string; after: string }) {
  return <li className="rounded-xl border border-border-subtle bg-surface px-4 py-3">
    <div className="flex flex-wrap items-center gap-2">
      <StatusPill tone="proposal">Changed</StatusPill>
      <span className="text-xs text-text-muted">Title</span>
    </div>
    <p className="mb-0 mt-2 text-sm font-semibold leading-6 text-text-primary wrap-anywhere">
      <Words words={wordDiff(before || "Untitled", after || "Untitled").map((part) => ({ type: part.kind, text: part.text }))} />
    </p>
  </li>;
}

export function VersionDiff({ diff, versionTitle, currentTitle }: { diff: VersionDiffData; versionTitle: string; currentTitle: string }) {
  const titleChanged = versionTitle.trim() !== currentTitle.trim();
  const nothing = !diff.blocks.length && !titleChanged;
  return <section aria-label="Differences from the current page" className="min-w-0">
    <p className="m-0 text-sm text-text-secondary" role="status">
      {nothing ? "No differences from the current page." : `From this version to the current page: ${[diff.blocks.length ? diffSummary(diff.counts) : null, titleChanged ? "title changed" : null].filter(Boolean).join(", ")}.`}
    </p>
    {nothing ? null : <>
      <p className="mb-0 mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted" aria-hidden="true">
        <span><del className="history-removed">Struck through</del> not in the current page</span>
        <span><ins className="history-added">Underlined</ins> new in the current page</span>
      </p>
      <ol className="m-0 mt-3 list-none space-y-2.5 p-0" aria-label="Changed blocks">
        {titleChanged ? <TitleChange before={versionTitle} after={currentTitle} /> : null}
        {diff.blocks.map((block) => {
          const change = CHANGE[block.change];
          return <li key={`${block.change}-${block.blockId}`} className="rounded-xl border border-border-subtle bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={change.tone}>{change.label}</StatusPill>
              <span className="text-xs text-text-muted">{blockTypeLabel(block.type)}</span>
            </div>
            <p className="mb-0 mt-2 whitespace-pre-wrap text-sm leading-6 text-text-primary wrap-anywhere">
              {block.words.length ? <Words words={block.words} /> : <span className="italic text-text-muted">Empty {blockTypeLabel(block.type).toLowerCase()}</span>}
            </p>
          </li>;
        })}
      </ol>
    </>}
  </section>;
}
