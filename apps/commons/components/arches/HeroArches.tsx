"use client";

import { useId, type ReactNode } from "react";

import { HERO_SHOWN, middlePiers, restOf } from "@/lib/arches/layout";

import { ArchDrawing, BandText, joinClasses, PatternDefs, patternIds, PierButton, PierDrawing, vars, type Pier } from "./parts";
import styles from "./arches.module.css";

export type HeroArchesProps = {
  /** Two or more, in order. A phone shows the middle two, a tablet the middle three. */
  piers: readonly Pier[];
  /** The decision on each arch, from left to right: one fewer than the piers. */
  decisions: readonly string[];
  /** Called with the pier's id. The page owns the state, so some piers can refuse to drop. */
  onPress: (id: string) => void;
  /** One sentence above the drawing, announced when it changes but not on load. */
  status: ReactNode;
  /** Around the sentence: its margins, when they are not the drawing's. */
  statusClassName?: string;
  /** Under a decision whose reason gave way. */
  gaveWayLabel?: string;
  label?: string;
  className?: string;
};

// Blank stone past the last reason on each side, enough for a 4K screen.
const BEYOND = [1, 2, 3, 4, 5, 6];

/**
 * The landing page's bridge: a row of decisions that runs off both edges of the
 * screen. It fills the width it is given and expects the forest behind it.
 */
export function HeroArches({ piers, decisions, onPress, status, statusClassName, gaveWayLabel = "Reopened", label = "The reasons these decisions rest on", className }: HeroArchesProps) {
  const id = useId();
  const patterns = patternIds(id);
  const views = HERO_SHOWN.map((shown) => ({ shown, ...middlePiers(piers.length, shown) }));
  const marksAt = (index: number) => Object.fromEntries(views.map(({ shown, start, size }) => [`data-show-${shown}`, joinClasses(
    index >= start && index < start + size && "shown",
    index === start && "first",
    index === start + size - 1 && "last",
  )]));

  return <div className={joinClasses(styles.bridge, styles.hero, className)}>
    <div className={statusClassName}><div role="status" className={styles.heroStatus}>{status}</div></div>
    <div className={styles.measure}>
      <div className={styles.probe}>
        <PatternDefs {...patterns} />
        <div className={styles.viaduct} style={vars(Object.fromEntries(views.flatMap(({ shown, size }) => [[`--m${shown}`, Math.max(size, 2)], [`--n${shown}`, size]])))}>
          <div aria-hidden="true" className={styles.beyond}>
            {BEYOND.map((step) => <div key={step} className={styles.beyondPair}>
              <div className={styles.beyondLeft} style={vars({ "--step": step })}><PierDrawing {...patterns} gaveWay={false} shaded /></div>
              <div className={styles.beyondRight} style={vars({ "--step": step })}><PierDrawing {...patterns} gaveWay={false} shaded /></div>
              {step > 1 ? <>
                <div className={styles.beyondArchLeft} style={vars({ "--step": step })}><ArchDrawing {...patterns} coral={false} /></div>
                <div className={styles.beyondArchRight} style={vars({ "--step": step })}><ArchDrawing {...patterns} coral={false} /></div>
              </> : null}
            </div>)}
          </div>
          <ol aria-label={label} className={joinClasses(styles.list, styles.heroList)}>
            {piers.map((pier, index) => {
              const next = piers[index + 1];
              const rest = next ? restOf(pier.state, next.state) : "level";
              const gaveWay = pier.state === "GAVE_WAY";
              const above = [decisions[index - 1], decisions[index]].filter(Boolean);
              return <li key={pier.id} {...marksAt(index)} className={styles.item} style={vars(Object.fromEntries(views.map(({ shown, start }) => [`--x${shown}`, index - start])))}>
                <PierButton pier={pier} pressed={gaveWay} onPress={() => onPress(pier.id)} patterns={patterns} showState shaded describedBy={above.length ? `${id}above${index}` : undefined} />
                {above.length ? <span id={`${id}above${index}`} className={joinClasses(styles.holds, styles.quiet)}>Holds up {above.map((decision) => `“${decision}”`).join(" and ")}</span> : null}
                {/* The arches past either end of what fits are blank, but still rest on these piers. */}
                <div aria-hidden="true" data-rest={gaveWay ? "right" : "level"} className={joinClasses(styles.arch, styles.edgeLeft, styles.moves)}><ArchDrawing {...patterns} coral={false} /></div>
                <div aria-hidden="true" data-rest={gaveWay ? "left" : "level"} className={joinClasses(styles.arch, styles.edgeRight, styles.moves)}><ArchDrawing {...patterns} coral={false} /></div>
                {next ? <>
                  <div aria-hidden="true" data-rest={rest} className={joinClasses(styles.arch, styles.between, styles.moves)}><ArchDrawing {...patterns} coral={rest !== "level"} /></div>
                  <BandText rest={rest} className={joinClasses(styles.between, styles.heroWords)}>
                    <span className={styles.title}>{decisions[index]}</span>
                    {rest === "level" ? null : <span className={styles.second}>{gaveWayLabel}</span>}
                  </BandText>
                </> : null}
              </li>;
            })}
          </ol>
        </div>
      </div>
    </div>
  </div>;
}
