import type { ReactNode } from "react";

import type { PageJson } from "@/lib/pages/schema/json";

// A read-only rendering of template content (knowledge FRD, FR-23: "each with
// a preview"). Only the page schema's nodes are drawn, as plain React
// elements: nothing is ever set as HTML, links are not followed, and anything
// unknown is skipped. The editor (row 3) is not needed to show a preview.

type Node = PageJson;

const attr = (node: Node, name: string): unknown => node.attrs?.[name];

function Chip({ children }: { children: ReactNode }) {
  return <span className="mx-0.5 inline-flex items-center rounded-md bg-surface-active px-1.5 py-px text-[0.92em] font-medium text-text-primary">{children}</span>;
}

function renderText(node: Node, key: number): ReactNode {
  let content: ReactNode = node.text ?? "";
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") content = <strong className="font-semibold text-text-primary">{content}</strong>;
    else if (mark.type === "italic") content = <em>{content}</em>;
    else if (mark.type === "strike") content = <s>{content}</s>;
    else if (mark.type === "code") content = <code className="rounded bg-surface-active px-1 font-mono text-[0.88em]">{content}</code>;
    else if (mark.type === "highlight") content = <mark className="rounded-sm bg-callout px-0.5 text-text-primary">{content}</mark>;
    else if (mark.type === "link") content = <span className="text-brand-link underline underline-offset-2">{content}</span>;
  }
  return <span key={key}>{content}</span>;
}

function renderInline(nodes: Node[] | undefined): ReactNode[] {
  return (nodes ?? []).map((node, index) => {
    switch (node.type) {
      case "text": return renderText(node, index);
      case "mention": return <Chip key={index}>@{String(attr(node, "label") ?? "member")}</Chip>;
      case "dateChip": return <Chip key={index}>{String(attr(node, "date") ?? "Date")}</Chip>;
      case "pageLink": return <Chip key={index}>Linked page</Chip>;
      case "decisionChip": return <Chip key={index}>Decision</Chip>;
      case "discussionChip": return <Chip key={index}>Discussion</Chip>;
      case "hardBreak": return <br key={index} />;
      default: return null;
    }
  });
}

const HEADING_CLASSES: Record<number, string> = {
  1: "mt-5 text-xl font-semibold text-text-primary",
  2: "mt-5 text-[1.0625rem] font-semibold text-text-primary",
  3: "mt-4 text-[0.95rem] font-semibold text-text-primary",
};

function Empty() {
  // An empty line keeps its height, as in the editor.
  return <span aria-hidden="true">{" "}</span>;
}

function renderBlock(node: Node, key: number, headingBase: number): ReactNode {
  const children = (content: Node[] | undefined) => (content ?? []).map((child, index) => renderBlock(child, index, headingBase));
  switch (node.type) {
    case "paragraph": {
      const inline = renderInline(node.content);
      return <p key={key} className="mt-2 leading-6">{inline.length ? inline : <Empty />}</p>;
    }
    case "heading": {
      const level = Math.min(3, Math.max(1, Number(attr(node, "level") ?? 2)));
      return <div key={key} role="heading" aria-level={Math.min(6, headingBase + level - 1)} className={HEADING_CLASSES[level]}>{renderInline(node.content)}</div>;
    }
    case "bulletList": return <ul key={key} className="mt-2 list-disc space-y-1 pl-5">{children(node.content)}</ul>;
    case "orderedList": return <ol key={key} className="mt-2 list-decimal space-y-1 pl-5">{children(node.content)}</ol>;
    case "listItem": return <li key={key} className="[&>p:first-child]:mt-0">{children(node.content)}</li>;
    case "taskList": return <ul key={key} className="mt-2 space-y-1">{children(node.content)}</ul>;
    case "taskItem": {
      const checked = attr(node, "checked") === true;
      return <li key={key} className="flex items-start gap-2">
        <span aria-hidden="true" className={`mt-[0.3rem] grid size-3.5 shrink-0 place-items-center rounded-[4px] border ${checked ? "border-brand-action bg-brand-action" : "border-control-border bg-surface"}`} />
        <span className="sr-only">{checked ? "Done:" : "To-do:"}</span>
        <div className="min-w-0 flex-1 [&>p:first-child]:mt-0">{children(node.content)}</div>
      </li>;
    }
    case "blockquote": return <blockquote key={key} className="mt-2 border-l-2 border-border pl-3 text-text-secondary">{children(node.content)}</blockquote>;
    case "callout": return <div key={key} className="mt-3 flex gap-2.5 rounded-[10px] border border-callout-line bg-callout px-3 py-2.5">
      <span aria-hidden="true">{String(attr(node, "emoji") ?? "💡")}</span>
      <div className="min-w-0 flex-1 [&>p:first-child]:mt-0">{children(node.content)}</div>
    </div>;
    case "decisionDraft": {
      const inline = renderInline(node.content);
      return <div key={key} className="mt-3 rounded-[10px] border border-dashed border-border bg-surface-subtle px-3 py-2.5">
        <p className="type-canopy-label m-0 text-[0.6875rem] tracking-[0.06em]">Decision to record</p>
        <p className="m-0 mt-1 leading-6">{inline.length ? inline : <span className="text-text-muted">The decision to propose</span>}</p>
      </div>;
    }
    case "codeBlock": return <pre key={key} className="mt-2 overflow-x-auto rounded-[10px] bg-surface-active p-3 font-mono text-xs"><code>{(node.content ?? []).map((child) => child.text ?? "").join("")}</code></pre>;
    case "horizontalRule": return <hr key={key} className="my-4 border-border-subtle" />;
    case "details": return <div key={key} className="mt-2 rounded-[10px] border border-border-subtle px-3 py-2">{children(node.content)}</div>;
    case "detailsSummary": return <p key={key} className="m-0 font-medium">▸ {renderInline(node.content)}</p>;
    case "detailsContent": return <div key={key} className="pl-4">{children(node.content)}</div>;
    case "table": return <div key={key} className="mt-2 overflow-x-auto"><table className="w-full border-collapse text-left text-xs"><tbody>{children(node.content)}</tbody></table></div>;
    case "tableRow": return <tr key={key}>{children(node.content)}</tr>;
    case "tableHeader": return <th key={key} className="border border-border-subtle px-2 py-1 font-semibold">{children(node.content)}</th>;
    case "tableCell": return <td key={key} className="border border-border-subtle px-2 py-1">{children(node.content)}</td>;
    case "decisionEmbed": return <div key={key} className="mt-3 rounded-[10px] border border-border-subtle bg-surface-subtle px-3 py-2.5 text-text-muted">Decision card</div>;
    case "image":
    case "fileBlock": return <div key={key} className="mt-3 rounded-[10px] border border-border-subtle bg-surface-subtle px-3 py-2.5 text-text-muted">{node.type === "image" ? "Image" : "File"}</div>;
    default: return null;
  }
}

// headingBase: the level of the heading the preview sits under, so its
// headings continue the outline without skipping (templates use Heading 2
// for sections, announced one level below that heading).
export function TemplatePreviewBody({ content, headingBase = 2 }: { content: unknown; headingBase?: number }) {
  const json = content && typeof content === "object" ? (content as Node) : null;
  const blocks = json?.type === "doc" ? json.content ?? [] : [];
  if (!blocks.length) return <p className="m-0 text-sm text-text-muted">This template starts with an empty page.</p>;
  return <div className="text-sm text-text-secondary [&>*:first-child]:mt-0">{blocks.map((block, index) => renderBlock(block, index, headingBase))}</div>;
}
