import type { CSSProperties, ReactNode } from "react";

import type { PierState, Rest } from "@/lib/arches/layout";

import styles from "./arches.module.css";

export type Pier = {
  /** Stable while the page is open: a pier drops when the same id changes state. */
  id: string;
  /** The reason in full. The plaque shows three lines of it. */
  text: string;
  state: PierState;
  /** A few words under the state on the plaque, such as "Since 20 March 2024". */
  note?: string;
};

export const STATE_WORDS: Record<PierState, string> = { HOLDS: "Still true", GAVE_WAY: "No longer true" };

// On a decision, only a public premise says "Still true": nobody checks a
// private reason, so one that holds is what a member marked it as.
export function reasonWords(reason: { state: PierState; premise?: unknown }) {
  return reason.state === "HOLDS" && !reason.premise ? "Marked as holding" : STATE_WORDS[reason.state];
}

export function joinClasses(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

export function patternIds(id: string) {
  return { stone: `${id}stone`, hatch: `${id}hatch` };
}
export type Patterns = ReturnType<typeof patternIds>;

/** The masonry and the shading. Not display: none, or the fills disappear. */
export function PatternDefs({ stone, hatch }: Patterns) {
  return <svg width="0" height="0" aria-hidden="true" focusable="false" className={styles.defs}>
    <defs>
      <pattern id={stone} width="46" height="36" patternUnits="userSpaceOnUse"><path d="M0 .5H46M0 18.5H46M12.5 0V18M35.5 18V36" className={styles.joints} /></pattern>
      <pattern id={hatch} width="6" height="4" patternUnits="userSpaceOnUse"><path d="M0 1H6" className={styles.shade} /></pattern>
    </defs>
  </svg>;
}

const INTRADOS = "M70 190A80 80 0 0 1 160 110.6A80 80 0 0 0 90 190Z";
const SPANDRELS = "M0 0H300.5V190.5H230A80 80 0 0 0 70 190.5H0Z";
const MASONRY = "M0 64H300.5V190H230A80 80 0 0 0 70 190H0Z";
const RING = "M52 190A98 98 0 0 1 248 190H230A80 80 0 0 0 70 190Z";
const JOINTS = "M228.3 173.4L245.9 169.6M223.1 157.5L239.5 150.1M214.7 143.0L229.3 132.4M203.5 130.5L215.6 117.2M190.0 120.7L199.0 105.1M174.7 113.9L180.3 96.8M158.4 110.4L160.2 92.5M141.6 110.4L139.8 92.5M125.3 113.9L119.7 96.8M110.0 120.7L101.0 105.1M96.5 130.5L84.4 117.2M85.3 143.0L70.7 132.4M76.9 157.5L60.5 150.1M71.7 173.4L54.1 169.6";
const KEYSTONE = "M141 110L137 84H163L159 110Z";

/** One arch's stones, one pitch (300) wide and 190 high. */
export function ArchShapes({ stone, hatch, coral }: Patterns & { coral: boolean }) {
  return <>
    <path d={INTRADOS} className={styles.reveal} /><path d={INTRADOS} fill={`url(#${hatch})`} />
    <path d={SPANDRELS} className={styles.stone} /><path d={MASONRY} fill={`url(#${stone})`} />
    <path d={RING} className={styles.cut} /><path d={JOINTS} className={styles.line} /><path d={KEYSTONE} className={styles.keystone} />
    <rect width="300.5" height="58" className={joinClasses(styles.band, coral && styles.coral)} />
    <path d="M0 .75H300.5M0 58H300.5M0 64H300.5" className={styles.course} />
  </>;
}

/** A pier under an arch in a drawing that does not move: 140 wide from `x`. */
export function PierShape({ stone, hatch, x, height }: Patterns & { x: number; height: number }) {
  return <g transform={`translate(${x} 190)`}>
    <rect x="140" width="20" height={height - 190} className={styles.reveal} /><rect x="140" width="20" height={height - 190} fill={`url(#${hatch})`} />
    <rect width="140" height={height - 190} className={styles.stone} /><rect width="140" height={height - 190} fill={`url(#${stone})`} />
    <path d={`M.75 0V${height - 190}M139.25 0V${height - 190}`} className={styles.course} />
  </g>;
}

/**
 * One arch, in a 300 by 190 box that is one pitch wide. At either end of a row
 * it also carries the half pier that no neighbour covers, drawn a little over the
 * arch so that no seam shows when it turns.
 */
export function ArchDrawing({ stone, hatch, coral, ends = false }: Patterns & { coral: boolean; ends?: boolean }) {
  const band = joinClasses(styles.band, coral && styles.coral);
  return <svg viewBox="0 0 300 190" aria-hidden="true" focusable="false" className={styles.archSvg}>
    <ArchShapes stone={stone} hatch={hatch} coral={coral} />
    {ends ? <>
      <g className={styles.startEnd}>
        <rect x="-70" y="56" width="74" height="134.5" className={styles.stone} /><rect x="-70" y="64" width="74" height="126" fill={`url(#${stone})`} />
        <rect x="-70" width="74" height="58" className={band} />
        <path d="M-69.25 190V0M-70 .75H4M-70 58H4M-70 64H4" className={styles.course} />
      </g>
      <g className={styles.finishEnd}>
        <rect x="296" y="56" width="74" height="134.5" className={styles.stone} /><rect x="296" y="64" width="74" height="126" fill={`url(#${stone})`} />
        <rect x="296" width="74" height="58" className={band} />
        <path d="M369.25 190V0M296 .75H370M296 58H370M296 64H370" className={styles.course} />
      </g>
    </> : null}
  </svg>;
}

/** The flat beam over a pier that stands alone: 440 by 64, the same scale as an arch. */
export function BeamDrawing({ coral }: { coral: boolean }) {
  return <svg viewBox="0 0 440 64" aria-hidden="true" focusable="false" className={styles.archSvg}>
    <rect width="440" height="64" className={styles.stone} />
    <rect width="440" height="58" className={joinClasses(styles.band, coral && styles.coral)} />
    <path d="M.75 0V64M439.25 0V64M0 .75H440M0 58H440M0 63.25H440" className={styles.course} />
  </svg>;
}

export function PierDrawing({ stone, hatch, gaveWay, shaded = false }: Patterns & { gaveWay: boolean; shaded?: boolean }) {
  return <svg aria-hidden="true" focusable="false" className={styles.pierSvg}>
    <g className={styles.side}><rect x="100%" width="14.3%" height="100%" className={styles.reveal} /><rect x="100%" width="14.3%" height="100%" fill={`url(#${hatch})`} /></g>
    <rect width="100%" height="100%" className={joinClasses(styles.face, gaveWay && styles.coral)} />
    <rect width="100%" height="100%" fill={`url(#${stone})`} />
    {shaded ? <rect x="78%" width="22%" height="100%" fill={`url(#${hatch})`} /> : null}
  </svg>;
}

/** A reason: a button whose name is its text and its state, in words. */
export function PierButton({ pier, words = STATE_WORDS[pier.state], pressed, onPress, patterns, showState, shaded, describedBy }: {
  pier: Pier;
  /** The state in words, when it is not the usual ones. */
  words?: string;
  pressed: boolean;
  onPress: () => void;
  patterns: Patterns;
  /** Show the state of a reason that holds too. One that gave way always shows it. */
  showState: boolean;
  shaded?: boolean;
  describedBy?: string;
}) {
  const gaveWay = pier.state === "GAVE_WAY";
  return <span className={styles.footing}>
    <button type="button" aria-pressed={pressed} aria-describedby={describedBy} onClick={onPress} className={joinClasses(styles.pier, styles.moves)} data-state={pier.state}>
      <PierDrawing {...patterns} gaveWay={gaveWay} shaded={shaded} />
      <span className={styles.plaque}>
        <span className={styles.text}>{pier.text}</span>{" "}
        <span className={joinClasses(styles.state, !showState && !gaveWay && styles.quiet)}>{words}</span>
        {pier.note ? <>{" "}<span className={styles.note}>{pier.note}</span></> : null}
      </span>
    </button>
  </span>;
}

/** Words on the band. They move with the arch they stand on. */
export function BandText({ rest, className, children }: { rest: Rest; className?: string; children: ReactNode }) {
  return <div aria-hidden="true" data-rest={rest} className={joinClasses(styles.words, styles.moves, "font-serif", className)}>{children}</div>;
}

/** Custom properties on a style, which React's own type leaves out. */
export function vars(values: Record<`--${string}`, string | number>) {
  return values as CSSProperties;
}
