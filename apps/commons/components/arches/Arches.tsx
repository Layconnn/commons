"use client";

import { useId, useState, type ReactNode } from "react";

import { PER_ROW, placePiers, restOf, rowSizes, topRowText, type Rest } from "@/lib/arches/layout";

import { ArchDrawing, BandText, BeamDrawing, joinClasses, PatternDefs, patternIds, PierButton, reasonWords, vars, type Pier } from "./parts";
import styles from "./arches.module.css";

export type Reason = Pier & {
  /** The public premise this reason is tied to, when it has one. */
  premise?: { number: number };
  /** What selecting the pier shows under the drawing, such as the note. It is read out. */
  detail?: ReactNode;
  /** Links and controls for the selected reason. They follow its detail and are not read out with it. */
  actions?: ReactNode;
};

export type ArchesProps = {
  /** The decision, written along the top of the bridge. The page's heading still has to say it. */
  title: string;
  /** A second text on the bridge, such as "Reopened 20 March". */
  band?: string;
  /** In order. Any number: none shows the empty line. */
  piers: readonly Reason[];
  /** The list's name for a screen reader. */
  label?: string;
  /** Shown after "Nothing written down yet", for those who can add a reason. */
  empty?: ReactNode;
  className?: string;
};

const NOTICE_LENGTH = 120;

function short(text: string) {
  return text.length > NOTICE_LENGTH ? `${text.slice(0, NOTICE_LENGTH).trimEnd()}…` : text;
}

/** The reason as a sentence, since its state follows as another. */
function sentence(text: string) {
  return /[.!?…]$/.test(text.trim()) ? text : `${text.trimEnd()}.`;
}

function noticeFor(changed: readonly Reason[]) {
  const fell = changed.filter((pier) => pier.state === "GAVE_WAY");
  const told = fell.length ? fell : changed;
  const verb = fell.length ? "no longer true" : told.every((pier) => pier.premise) ? "true again" : "marked as holding again";
  return told.length === 1 ? `“${short(told[0]!.text)}” is ${verb}.` : `${told.length} reasons are ${verb}.`;
}

/** What each choice of piers per row needs to know about each pier, for the style sheet. */
function layoutFor(piers: readonly Reason[], hasBand: boolean) {
  return PER_ROW.map((perRow) => {
    const places = placePiers(piers.length, perRow);
    const sizes = rowSizes(piers.length, perRow);
    const top: Rest[] = [];
    for (let index = 0; index < (sizes[0] ?? 0) - 1; index += 1) top.push(restOf(piers[index]!.state, piers[index + 1]!.state));
    const text = topRowText(top, hasBand);
    return {
      perRow,
      sizes,
      lastHead: places.at(-1)?.head ?? 0,
      piers: places.map((place, index) => {
        const arch = place.row === 0 && !place.last ? index : -1;
        const title = arch >= 0 && arch === text.titleArches - 1;
        return {
          ...place,
          titleArches: text.titleArches,
          marks: joinClasses(
            place.row === 0 && "top",
            place.alone && "alone",
            place.last && "last",
            !place.last && place.first && "start",
            !place.last && places[index + 1]?.last && "finish",
            title && "title",
            title && hasBand && text.bandArch === null && "both",
            arch >= 0 && arch === text.bandArch && "band",
          ),
        };
      }),
    };
  });
}

/**
 * What a decision rests on: an arch for each pair of neighbouring reasons and a
 * pier for each reason (arch redesign FRD, FR-30 to FR-37). One list of buttons,
 * drawn as a bridge where there is room and as a plain list where there is not.
 */
export function Arches({ title, band, piers, label = "What this rests on", empty, className }: ArchesProps) {
  const patterns = patternIds(useId());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [seen, setSeen] = useState(piers);

  // A reason changed while the page was open (FR-35). The pier moves by itself,
  // since only its style changed; here it is put into words, once. The selected
  // reason already shows its state, so its detail says it instead.
  if (seen !== piers) {
    setSeen(piers);
    const before = new Map(seen.map((pier) => [pier.id, pier.state]));
    const changed = piers.filter((pier) => before.has(pier.id) && before.get(pier.id) !== pier.state && pier.id !== selectedId);
    if (changed.length) setNotice(noticeFor(changed));
  }

  const selected = piers.find((pier) => pier.id === selectedId) ?? null;
  const reopened = piers.some((pier) => pier.state === "GAVE_WAY");
  const layouts = layoutFor(piers, Boolean(band));

  const select = (id: string) => {
    setNotice("");
    setSelectedId((current) => (current === id ? null : id));
  };

  return <div className={joinClasses(styles.bridge, className)}>
    {piers.length ? <div className={styles.probe}>
      <PatternDefs {...patterns} />
      <ol aria-label={label} className={joinClasses(styles.list, styles.record)} style={vars(Object.fromEntries(layouts.flatMap(({ perRow, sizes, lastHead }) => [
        [`--m${perRow}`, Math.max(sizes[0] ?? 0, 2)], [`--rows${perRow}`, sizes.length], [`--tail${perRow}`, lastHead],
      ])))}>
        {piers.map((pier, index) => {
          const next = piers[index + 1];
          const rest = next ? restOf(pier.state, next.state) : "level";
          const marks = Object.fromEntries(layouts.map((layout) => [`data-per-${layout.perRow}`, layout.piers[index]!.marks]));
          const alone = layouts.some((layout) => layout.piers[index]!.alone);
          const marked = (mark: string) => layouts.some((layout) => layout.piers[index]!.marks.split(" ").includes(mark));
          return <li key={pier.id} {...marks} className={styles.item} style={vars(Object.fromEntries(layouts.flatMap(({ perRow, piers: places }) => {
            const place = places[index]!;
            return [[`--x${perRow}`, place.x], [`--row${perRow}`, place.row], [`--head${perRow}`, place.head], [`--span${perRow}`, place.titleArches]];
          })))}>
            <PierButton pier={pier} words={reasonWords(pier)} pressed={pier.id === selectedId} onPress={() => select(pier.id)} patterns={patterns} showState={false} />
            {next ? <div aria-hidden="true" data-rest={rest} className={joinClasses(styles.arch, styles.moves, reopened && styles.reopened)}><ArchDrawing {...patterns} coral={rest !== "level"} ends /></div> : null}
            {alone ? <div aria-hidden="true" data-state={pier.state} className={joinClasses(styles.beam, styles.moves)}>
              <BeamDrawing coral={pier.state === "GAVE_WAY"} />
              {index === 0 ? <div className={joinClasses(styles.beamWords, "font-serif")}><span className={styles.title} data-lines={band ? 1 : 2}>{title}</span>{band ? <span className={styles.second}>{band}</span> : null}</div> : null}
            </div> : null}
            {marked("title") ? <BandText rest={rest} className={styles.titleWords}><span className={styles.title}>{title}</span>{band ? <span className={joinClasses(styles.second, styles.shared)}>{band}</span> : null}</BandText> : null}
            {marked("band") ? <BandText rest={rest} className={styles.bandWords}><span className={styles.title}>{band}</span></BandText> : null}
          </li>;
        })}
      </ol>
    </div> : <div className={styles.empty}><p>Nothing written down yet</p>{empty}</div>}

    {/* Empty until someone selects a reason or one changes, so it is not read on load. */}
    <div role="status" aria-atomic="false" className={styles.status}>
      {notice ? <p key={notice} className={styles.notice}>{notice}</p> : null}
      {selected ? <div key={`${selected.id} ${selected.state}`} className={styles.detail}>
        <p className={styles.detailText}>{sentence(selected.text)} <span data-state={selected.state} className={styles.detailState}>{reasonWords(selected)}.</span></p>
        {selected.premise ? <p>Public premise P-{String(selected.premise.number).padStart(4, "0")}</p> : null}
        {selected.detail ? <div>{selected.detail}</div> : null}
      </div> : null}
    </div>
    {selected?.actions ? <div key={selected.id} className={styles.actions}>{selected.actions}</div> : null}
  </div>;
}
