"use client";

import { Maximize2, Minus, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { layoutGraph, NODE_HEIGHT, NODE_WIDTH, type PlacedNode } from "@/lib/decision-graph/layout";
import { EDGE_LEGEND, EDGE_TEXT, STATUS_TEXT, wrapLabel, type GraphEdgeData, type GraphEdgeType, type GraphNodeData, type GraphStatus } from "./graphText";

// The decision graph as plain SVG (signature depth TDD, "Why plain SVG";
// FRD FR-31, FR-32, NFR-4, NFR-5). Nodes carry a text label, a status shape
// and a status colour; edges are styled by type and named in a <title>. Tab
// moves through nodes in column order and Enter opens one. Pan by dragging
// (one finger on touch), zoom by pinching, Ctrl + wheel or the buttons.

const MIN_SCALE = 0.2;
const MAX_SCALE = 2;

type View = { x: number; y: number; scale: number };

// Stroke, dash and arrow per edge type; colours come from theme tokens so
// light and dark both hold.
const EDGE_STYLE: Record<GraphEdgeType, { stroke: string; dash?: string; width: number; arrow: boolean }> = {
  DEPENDS_ON: { stroke: "var(--brand-link)", width: 1.75, arrow: true },
  REPLACES: { stroke: "var(--on-status-replaced)", dash: "7 5", width: 1.75, arrow: true },
  CONFLICTS_WITH: { stroke: "var(--danger)", dash: "2 4", width: 2, arrow: false },
  RELATES_TO: { stroke: "var(--text-muted)", width: 1.25, arrow: false },
};

const STATUS_FILL: Record<GraphStatus, { chip: string; ink: string }> = {
  PROPOSED: { chip: "var(--status-proposal)", ink: "var(--on-status-proposal)" },
  DECIDED: { chip: "var(--status-decided)", ink: "var(--on-status-decided)" },
  SUPERSEDED: { chip: "var(--status-replaced)", ink: "var(--on-status-replaced)" },
};

// Proposal: an open circle; decided: a filled square; replaced: a diamond.
export function StatusShape({ status, x, y, size = 8 }: { status: GraphStatus; x: number; y: number; size?: number }) {
  const ink = STATUS_FILL[status].ink;
  const half = size / 2;
  if (status === "PROPOSED") return <circle cx={x + half} cy={y + half} r={half - 0.75} fill="none" stroke={ink} strokeWidth={1.5} />;
  if (status === "DECIDED") return <rect x={x} y={y} width={size} height={size} rx={1.5} fill={ink} />;
  return <path d={`M ${x + half} ${y} L ${x + size} ${y + half} L ${x + half} ${y + size} L ${x} ${y + half} Z`} fill={ink} />;
}

function clampScale(value: number) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

export function DecisionGraph({ workspaceId, nodes, edges }: { workspaceId: string; nodes: GraphNodeData[]; edges: GraphEdgeData[] }) {
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const layout = useMemo(() => layoutGraph(nodes, edges), [nodes, edges]);
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  // Tab order follows the picture: column by column, top to bottom.
  const ordered = useMemo(() => [...layout.nodes].sort((a, b) => Number(b.linked) - Number(a.linked) || a.rank - b.rank || a.order - b.order), [layout]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const [active, setActive] = useState<string | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ distance: number; scale: number } | null>(null);
  const fitted = useRef(false);

  // The whole graph in view, no larger than its natural size.
  const fit = useCallback(() => {
    if (!size.width || !size.height) return;
    const scale = clampScale(Math.min(1, size.width / layout.width, size.height / layout.height));
    setView({ scale, x: (size.width - layout.width * scale) / 2, y: Math.max(0, (size.height - layout.height * scale) / 2) });
  }, [layout, size]);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Fit once the frame has a size, and again when the set of decisions
  // changes (a filter); a live update that only adds a link keeps the view.
  const nodeKey = useMemo(() => nodes.map((node) => node.id).sort().join(","), [nodes]);
  useEffect(() => { fitted.current = false; }, [nodeKey]);
  useEffect(() => {
    if (fitted.current || !size.width) return;
    fitted.current = true;
    fit();
  }, [fit, size.width]);

  const zoomAt = useCallback((factor: number, centreX = size.width / 2, centreY = size.height / 2) => {
    setView((current) => {
      const scale = clampScale(current.scale * factor);
      const ratio = scale / current.scale;
      return { scale, x: centreX - (centreX - current.x) * ratio, y: centreY - (centreY - current.y) * ratio };
    });
  }, [size]);

  // Ctrl + wheel (and a trackpad pinch) zooms; a plain wheel scrolls the
  // page. React's wheel listener is passive, so this one is added by hand.
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const onWheel = (event: globalThis.WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomAt(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - rect.left, event.clientY - rect.top);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Keeps a focused node on screen while tabbing through the graph.
  const reveal = (node: PlacedNode) => {
    setView((current) => {
      const left = current.x + node.x * current.scale;
      const top = current.y + node.y * current.scale;
      const right = left + NODE_WIDTH * current.scale;
      const bottom = top + NODE_HEIGHT * current.scale;
      const margin = 24;
      let { x, y } = current;
      if (left < margin) x += margin - left;
      else if (right > size.width - margin) x -= right - (size.width - margin);
      if (top < margin) y += margin - top;
      else if (bottom > size.height - margin) y -= bottom - (size.height - margin);
      return x === current.x && y === current.y ? current : { ...current, x, y };
    });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    // Nodes handle their own presses.
    if ((event.target as Element).closest("[data-node]")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { distance: Math.hypot(a!.x - b!.x, a!.y - b!.y), scale: view.scale };
    }
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const rect = event.currentTarget.getBoundingClientRect();
      const target = clampScale(gesture.current.scale * (distance / Math.max(1, gesture.current.distance)));
      zoomAt(target / view.scale, (a!.x + b!.x) / 2 - rect.left, (a!.y + b!.y) / 2 - rect.top);
      return;
    }
    setView((current) => ({ ...current, x: current.x + point.x - previous.x, y: current.y + point.y - previous.y }));
  };
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) gesture.current = null;
  };
  const open = (id: string) => router.push(`/workspace/${workspaceId}/decisions/${id}`);
  const onNodeKey = (event: KeyboardEvent<SVGGElement>, id: string) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(id); }
  };

  const touching = (edge: GraphEdgeData) => active !== null && (edge.from === active || edge.to === active);
  const control = "inline-flex size-9 items-center justify-center rounded-[9px] border border-border bg-surface text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring";

  return <div className="flex min-w-0 flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ul aria-label="Legend" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-secondary">
        {(["PROPOSED", "DECIDED", "SUPERSEDED"] as const).map((status) => <li key={status} className="inline-flex items-center gap-1.5">
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><StatusShape status={status} x={2} y={2} /></svg>{STATUS_TEXT[status]}
        </li>)}
        {EDGE_LEGEND.map((item) => {
          const style = EDGE_STYLE[item.type];
          return <li key={item.type} className="inline-flex items-center gap-1.5">
            <svg aria-hidden="true" width="26" height="10" viewBox="0 0 26 10"><line x1="1" y1="5" x2={style.arrow ? 19 : 25} y2="5" stroke={style.stroke} strokeWidth={style.width} strokeDasharray={style.dash} />{style.arrow ? <path d="M 18 1.5 L 25 5 L 18 8.5 Z" fill={style.stroke} /> : null}</svg>{item.label}
          </li>;
        })}
      </ul>
      <div role="group" aria-label="Zoom" className="flex items-center gap-1.5">
        <button type="button" onClick={() => zoomAt(1 / 1.25)} aria-label="Zoom out" title="Zoom out" className={control}><Minus size={15} aria-hidden="true" /></button>
        <span aria-live="polite" className="min-w-12 text-center text-xs tabular-nums text-text-muted">{Math.round(view.scale * 100)}%</span>
        <button type="button" onClick={() => zoomAt(1.25)} aria-label="Zoom in" title="Zoom in" className={control}><Plus size={15} aria-hidden="true" /></button>
        <button type="button" onClick={fit} aria-label="Fit the graph" title="Fit the graph" className={control}><Maximize2 size={15} aria-hidden="true" /></button>
      </div>
    </div>
    <div ref={frame} className="relative h-[min(70dvh,44rem)] min-h-80 overflow-hidden rounded-2xl border border-border-subtle bg-surface-subtle">
      <svg
        ref={svg}
        role="group"
        aria-label={`Decision graph: ${nodes.length} ${nodes.length === 1 ? "decision" : "decisions"}, ${edges.length} ${edges.length === 1 ? "link" : "links"}. Tab to a decision and press Enter to open it.`}
        width="100%" height="100%"
        className="block cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      >
        <defs>
          {(Object.keys(EDGE_STYLE) as GraphEdgeType[]).filter((type) => EDGE_STYLE[type].arrow).map((type) => <marker key={type} id={`graph-arrow-${type}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 Z" fill={EDGE_STYLE[type].stroke} />
          </marker>)}
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          <g aria-hidden="true">
            {layout.edges.map((edge) => {
              const style = EDGE_STYLE[edge.type];
              const from = byId.get(edge.from); const to = byId.get(edge.to);
              const lit = touching(edge);
              return <path key={edge.id} d={edge.path} fill="none" stroke={style.stroke} strokeWidth={lit ? style.width + 1.25 : style.width} strokeDasharray={style.dash}
                opacity={active && !lit ? 0.35 : 1} markerEnd={style.arrow ? `url(#graph-arrow-${edge.type})` : undefined}>
                <title>{`${from?.question ?? "A decision"} ${EDGE_TEXT[edge.type]} ${to?.question ?? "a decision"}`}</title>
              </path>;
            })}
          </g>
          {ordered.map((placed) => {
            const node = byId.get(placed.id);
            if (!node) return null;
            const fill = STATUS_FILL[node.status];
            const lines = wrapLabel(node.question);
            const chipWidth = 22 + STATUS_TEXT[node.status].length * 6.6;
            // The focusable link holds only shapes and its aria-label; the words
            // drawn on the card sit beside it, hidden from assistive tech, so the
            // name a screen reader hears (question first) is the only one
            // (WCAG 2.5.3: drawn text order differs from the spoken name).
            return <g key={node.id} transform={`translate(${placed.x} ${placed.y})`}>
              <title>{`${node.question} (${STATUS_TEXT[node.status]})`}</title>
              <g data-node="" role="link" tabIndex={0}
                aria-label={`${node.question}, ${STATUS_TEXT[node.status]}`}
                className="group cursor-pointer outline-none"
                onClick={() => open(node.id)} onKeyDown={(event) => onNodeKey(event, node.id)}
                onFocus={() => { setActive(node.id); reveal(placed); }} onBlur={() => setActive(null)}
                onPointerEnter={() => setActive(node.id)} onPointerLeave={() => setActive((current) => (current === node.id ? null : current))}>
                <rect x={-4} y={-4} width={NODE_WIDTH + 8} height={NODE_HEIGHT + 8} rx={14} fill="none" stroke="var(--focus-ring)" strokeWidth={2.5} className="opacity-0 group-focus-visible:opacity-100" />
                <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={11} fill="var(--surface)" stroke={active === node.id ? "var(--brand-link)" : "var(--border)"} strokeWidth={active === node.id ? 1.5 : 1} />
              </g>
              <g aria-hidden="true" pointerEvents="none">
                <rect x={10} y={8} width={chipWidth} height={18} rx={5} fill={fill.chip} />
                <StatusShape status={node.status} x={16} y={13} />
                <text x={29} y={21} fontSize={11} fontWeight={500} fill={fill.ink}>{STATUS_TEXT[node.status]}</text>
                {lines.map((line, index) => <text key={index} x={12} y={42 + index * 15} fontSize={12.5} fill="var(--text-primary)">{line}</text>)}
              </g>
            </g>;
          })}
        </g>
      </svg>
    </div>
  </div>;
}
