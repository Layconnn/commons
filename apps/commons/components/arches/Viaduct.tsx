import { useId } from "react";

import { ArchShapes, joinClasses, PatternDefs, patternIds, PierShape } from "./parts";
import styles from "./arches.module.css";

/**
 * The bridge as a picture: a row of arches that runs off both edges of whatever
 * holds it. It says nothing, so screen readers skip it. Expects forest behind it.
 * `scale` is the size of the drawing: 1 is 300 px from pier to pier.
 */
export function Viaduct({ scale = 0.56, height = 300, className }: { scale?: number; height?: number; className?: string }) {
  const id = useId();
  const patterns = patternIds(id);
  return <div aria-hidden="true" className={joinClasses(styles.bridge, styles.still, className)}>
    <PatternDefs {...patterns} />
    <svg width="100%" height={Math.round(height * scale)} focusable="false" className={styles.stillSvg}>
      <defs>
        {/* x: an arch, not a pier, stands in the middle. */}
        <pattern id={`${id}row`} x="50%" width="300" height={height} patternUnits="userSpaceOnUse" patternTransform={`scale(${scale})`}>
          <PierShape {...patterns} x={-70} height={height} /><PierShape {...patterns} x={230} height={height} />
          <ArchShapes {...patterns} coral={false} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id}row)`} />
    </svg>
  </div>;
}

/**
 * A bridge still being built: one arch for each span, in order, and dashed lines
 * where a span is planned. The page says the same in words.
 */
export function SpanBridge({ spans, className }: { spans: readonly { name: string; built: boolean }[]; className?: string }) {
  const patterns = patternIds(useId());
  const height = 300;
  // Built from the left, so the deck is one piece, from the first pier's edge.
  const built = spans.findIndex((span) => !span.built);
  const deck = 70 + (built < 0 ? spans.length * 300 + 70 : built * 300);
  const width = spans.length * 300 + 140;
  return <div aria-hidden="true" className={joinClasses(styles.bridge, styles.still, className)}>
    <PatternDefs {...patterns} />
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMaxYMax slice" focusable="false" className={styles.spanSvg}>
      {spans.map(({ name, built: done }, index) => <g key={name} transform={`translate(${70 + index * 300})`}>
        {index === 0 || spans[index - 1]!.built ? <PierShape {...patterns} x={-70} height={height} /> : null}
        {done ? <ArchShapes {...patterns} coral={false} /> : <path d={`M0 1H369V${height}M0 58H369M230 ${height}V190A80 80 0 0 0 70 190`} className={styles.planned} />}
        {done && index === spans.length - 1 ? <PierShape {...patterns} x={230} height={height} /> : null}
      </g>)}
      {deck > 70 ? <>
        <rect y="57" width="70.5" height="133.5" className={styles.stone} /><rect y="64" width="70.5" height="126" fill={`url(#${patterns.stone})`} />
        <rect width={deck} height="58" className={styles.band} />
        <path d={`M0 .75H${deck}M0 58H${deck}M0 64H70M.75 0V190M${deck - 0.75} 0V64`} className={styles.course} />
      </> : null}
      {spans.map(({ name, built: done }, index) => <g key={name} transform={`translate(${70 + index * 300})`}>
        <text x="150" y="39" textAnchor="middle" className={joinClasses(styles.spanName, !done && styles.spanPlanned)}>{name}</text>
      </g>)}
    </svg>
  </div>;
}
