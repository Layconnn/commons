import type { Hit, NoticeEntry } from "./types";

// Sample premises for the tests and for looking at the notice on one's own
// machine. Nothing in the app may import this: people see a notice only for a
// premise a curator has published (sample.test.tsx checks the imports).

type SampleEntry = NoticeEntry & { sample: RegExp };

const nodeSchedule = { sourceUrl: "https://raw.githubusercontent.com/nodejs/Release/main/schedule.json", sourceName: "Node.js release schedule" };

export const SAMPLE_ENTRIES: SampleEntry[] = [
  { number: 60, statement: "Node 20 gets security fixes", kind: "END_OF_SUPPORT", answer: "NO_LONGER", since: "2026-04-30", until: null, notice: "Node 20 no longer gets security fixes", instead: null, ...nodeSchedule, sample: /\bnode[ :@-]v?20\b/i },
  { number: 47, statement: "Node 18 gets security fixes", kind: "END_OF_SUPPORT", answer: "NO_LONGER", since: "2025-04-30", until: null, notice: "Node 18 no longer gets security fixes", instead: null, ...nodeSchedule, sample: /\bnode[ :@-]v?18\b/i },
  { number: 67, statement: "Earmark is maintained", kind: "RETIRED", answer: "NO_LONGER", since: "2026-06-17", until: null, notice: "Earmark is no longer maintained", instead: "Its author suggests MDEx.", sourceUrl: "https://hex.pm/packages/earmark", sourceName: "Hex", sample: /\bearmark\b/i },
  { number: 31, statement: "Redis is BSD licensed", kind: "LICENSE", answer: "NO_LONGER", since: "2024-03-20", until: null, notice: "Redis is no longer BSD licensed", instead: null, brokenFrom: "7.4", holdsWhen: "Version 7.2 and earlier keep the license.", sourceUrl: "https://redis.io/blog/redis-adopts-dual-source-available-licensing/", sourceName: "Redis", sample: /\bredis\b(?=.*\b(?:bsd|open source)\b)/i },
  { number: 70, statement: "TSLint is maintained", kind: "RETIRED", answer: "NO_LONGER", since: null, seenOn: "2027-01-01", until: null, notice: "TSLint is no longer maintained", instead: "ESLint", sourceUrl: "https://www.npmjs.com/package/tslint", sourceName: "npm", sample: /\btslint\b/i },
  { number: 52, statement: "Node 24 gets security fixes", kind: "END_OF_SUPPORT", answer: "HOLDS", since: null, until: "2028-04-30", notice: "", instead: null, ...nodeSchedule, sample: /\bnode[ :@-]v?24\b/i },
];

// Stands in for lib/premises/match/text.ts, without its rules about context,
// comparison and history.
export function sampleMatch(field: string, text: string, entries: SampleEntry[]): Hit[] {
  return entries.flatMap((entry) => {
    const found = entry.sample.exec(text);
    return found ? [{ number: entry.number, field, start: found.index, end: found.index + found[0].length }] : [];
  });
}
