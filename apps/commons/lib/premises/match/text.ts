// Which published premise does a written reason rely on? Fixed rules on names,
// versions and identifiers, the same in the browser and on the server: no
// network, no AI, no dependency (Public Premises FRD, FR-65 and FR-66).
//
// Silence is the default. A wrong notice teaches people to ignore the right
// ones, so every doubt (a range, a comparison, a refusal, history) drops the
// sentence. Real cases are missed on purpose; `text.test.ts` counts them.
//
// The text is hostile input. Every scan below is a single pass or a bounded
// look around a hit. No regular expression here has a repeat inside a repeat.

export type Kind = "END_OF_SUPPORT" | "RETIRED" | "IMAGE" | "LICENSE";

export type Match = {
  /** Product names, matched as whole words in any case. */
  names?: string[];
  /** If set, it must follow the name: "20" also matches 20.11, "5.0" only 5.0.x. */
  version?: string;
  /** Exact identifiers: no letter, digit, underscore or hyphen may touch them. */
  ids?: string[];
  /** For a name that is also an ordinary word: one of these must be in the sentence. */
  context?: string[];
  /** The sentence must state one of these. For a licence it must be said of the name. */
  claim?: string[];
};

export type Entry = {
  number: number;
  statement: string;
  kind: Kind;
  answer: "HOLDS" | "NO_LONGER";
  since: string | null;
  until: string | null;
  notice: string;
  instead: string | null;
  sourceUrl: string;
  sourceName: string;
  match: Match;
};

/** `start` and `end` are positions in the text that was passed in. */
export type Hit = { number: number; field: string; start: number; end: number };

/** What a hit needs from a premise. An `Entry` is one. */
export type Matchable = Pick<Entry, "number" | "kind" | "match">;

/** Text after this many characters is not read. The longest decision field holds 5,000. */
export const MATCH_TEXT_MAX = 20_000;
const ENTRIES_MAX = 2_000;
const WORDS_MAX = 60;
const WORD_LENGTH_MAX = 100;

// Fields that state the choice. The others hold what was rejected, or how
// things were, so they are never read (TDD, "What is read").
const READ_FIELDS = new Set([
  "title", "question", "outcome", "rationale", "consequences", "summary",
  "proposal", "bet", "rule", "fix", "prevention",
]);

/** A reason: "reason", or "reason" and "reasons" with a position, such as "reasons.2.text". */
export const isReasonField = (field: string) => /^reasons?(?![a-z])/i.test(field);

export const isReadField = (field: string) => isReasonField(field) || READ_FIELDS.has(field);

export function matchText(field: string, text: string, entries: Entry[]): Hit[] {
  if (!isReadField(field)) return [];
  const reason = isReasonField(field);
  const read = entries.filter((entry) => entry.answer === "NO_LONGER" || reason);
  return findPremises(text, read).map((hit) => ({ number: hit.number, field, start: hit.start, end: hit.end }));
}

/** The rules without the choice of field. The repository check uses it on decision records. */
export function findPremises(text: string, entries: Matchable[], max = MATCH_TEXT_MAX): { number: number; start: number; end: number }[] {
  if (!text || !entries.length) return [];
  const clean = cleanText(text.length > max ? text.slice(0, max) : text);
  const sentences = splitSentences(clean);
  if (!sentences.length) return [];
  const words = new Map<string, number>(); // each word, and where it is first
  for (const found of clean.text.matchAll(WORD_RUN)) {
    const word = found[0];
    if (!words.has(word)) words.set(word, found.index);
    // "node20" can be the name with its version joined to it.
    let end = word.length;
    while (end > 0 && isDigit(word[end - 1])) end--;
    const name = word.slice(0, end);
    if (name && !words.has(name)) words.set(name, found.index);
  }
  const hits: { number: number; start: number; end: number }[] = [];
  const seen = new Set<number>();
  for (const entry of entries.slice(0, ENTRIES_MAX)) {
    if (seen.has(entry.number)) continue;
    const hit = findEntry(clean, sentences, words, compile(entry));
    if (!hit) continue;
    seen.add(entry.number);
    hits.push({ number: entry.number, ...hit });
  }
  return hits.sort((a, b) => a.start - b.start || a.number - b.number);
}

// --- 1. Clean ---------------------------------------------------------------

// Removed text becomes this character, one for one, so positions never move.
// It is not a space: a removed address must not join "Node" to a later "20".
const GAP = "\u0001";

type Clean = { text: string; lines: Line[] };
type Line = { start: number; end: number; kind: "text" | "item" | "heading" | "blank" | "skip" };

const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\u00a0" || c === "\u202f";
const isDigit = (c: string) => c >= "0" && c <= "9";
function isWord(c: string) {
  if (c === "") return false;
  const code = c.charCodeAt(0);
  if (code < 128) return (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || (code >= 65 && code <= 90);
  return code >= 0xd800 && code <= 0xdfff ? true : /[\p{L}\p{N}\p{M}]/u.test(c);
}

function lower(text: string) {
  const all = text.toLowerCase();
  if (all.length === text.length) return all;
  // A few letters grow when lowered ("İ"). Leave those as they are.
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i].toLowerCase();
    out += c.length === 1 ? c : text[i];
  }
  return out;
}

const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"'`\u0001]+/g;
// Sections that hold what was not chosen, or how things were.
const ASIDE = /\b(?:alternatives?|considered|rejected|options|history|background|context|previous(?:ly)?|drawbacks?|problem|motivation|open questions|out of scope|non-goals|changelog|not chosen|references|see also)\b/;

export function cleanText(original: string): Clean {
  const text = lower(original);
  const out = text.split("");
  const hide = (from: number, to: number, by = GAP) => {
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = by;
  };

  for (let at = text.indexOf("<!--"); at !== -1;) {
    const close = text.indexOf("-->", at + 4);
    const end = close === -1 ? text.length : close + 3;
    hide(at, end);
    at = text.indexOf("<!--", end);
  }

  const lines: Line[] = [];
  let fence = "";
  let asideLevel = 0; // inside "## Alternatives" until a heading of that level
  let asideList = false; // after "Rejected:" until a blank line and then a new paragraph
  let afterBlank = false;
  for (let start = 0; start <= text.length;) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    const body = text.slice(start, end).trim();
    let kind: Line["kind"] = "text";

    if (fence) {
      if (body.startsWith(fence)) fence = "";
      kind = "skip";
    } else if (body.startsWith("```") || body.startsWith("~~~")) {
      fence = body.slice(0, 3);
      kind = "skip";
    } else if (!body) {
      kind = "blank";
    } else if (body.startsWith(">") && !body.startsWith(">=")) {
      kind = "skip";
    } else {
      const head = body.slice(0, 120);
      const level = /^(#{1,6})\s/.exec(head)?.[1].length ?? 0;
      const label = !level && body.length <= 80 && /^[^|]+(?::|:?\*\*:?)$/.test(head) && !/^[-*+]\s/.test(head);
      const item = /^(?:[-*+]|\d{1,3}[.)])\s/.test(head) || head.startsWith("|");
      if (level) {
        kind = "heading";
        asideList = false;
        if (!asideLevel || level <= asideLevel) asideLevel = ASIDE.test(head) ? level : 0;
      } else if (label) {
        kind = "heading";
        asideList = ASIDE.test(head);
      } else if (item) {
        kind = "item";
      } else if (afterBlank) {
        asideList = false;
      }
      if (asideLevel || asideList) kind = "skip";
    }
    afterBlank = kind === "blank";
    if (kind === "skip") hide(start, end);
    lines.push({ start, end, kind });
    if (newline === -1) break;
    start = newline + 1;
  }

  // Addresses go first, so that an underscore or star in one is not read as style.
  for (const found of text.matchAll(ADDRESS)) {
    let end = found.index + found[0].length;
    while (end > found.index && ".,;:!?)".includes(text[end - 1])) end--;
    hide(found.index, end);
  }

  for (const line of lines) {
    if (line.kind !== "skip" && line.kind !== "blank") cleanLine(text, out, line, hide);
  }
  return { text: out.join(""), lines };
}

function cleanLine(text: string, out: string[], line: Line, hide: (from: number, to: number, by?: string) => void) {
  let quote = -1;
  let strike = -1;
  for (let i = line.start; i < line.end; i++) {
    const c = text[i];
    if (c === "]" && text[i + 1] === "(") {
      // A link keeps its words and loses its address.
      const close = text.slice(i, Math.min(line.end, i + 2_000)).indexOf(")");
      if (close !== -1) {
        hide(i, i + close + 1, " ");
        i += close;
      }
    } else if (c === "`" || c === "*" || c === "[" || c === "]") {
      out[i] = " ";
    } else if (c === "_" && !(isWord(text[i - 1] ?? "") && isWord(text[i + 1] ?? ""))) {
      out[i] = " ";
    } else if (c === "~" && text[i + 1] === "~") {
      if (strike === -1) strike = i;
      else {
        hide(strike, i + 2);
        strike = -1;
      }
      i++;
    } else if (c === '"' || c === "\u201c" || c === "\u201d") {
      // Someone else's words: a quotation of four words or more. Shorter ones are names.
      if (quote === -1 || c === "\u201c") quote = i;
      else {
        if (text.slice(quote + 1, i).trim().split(/\s/).filter(Boolean).length >= 4) hide(quote, i + 1);
        quote = -1;
      }
    }
  }
}

// --- 2. Split ---------------------------------------------------------------

type Sentence = { start: number; end: number; refused?: boolean };

const ABBREVIATIONS = new Set(["vs", "e.g", "i.e", "eg", "ie", "cf", "approx", "ver", "min", "max", "incl", "resp", "no", "v"]);

export function splitSentences({ text, lines }: Clean): Sentence[] {
  const sentences: Sentence[] = [];
  const add = (start: number, end: number) => {
    if (end > start) sentences.push({ start, end });
  };
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i];
    if (first.kind === "blank" || first.kind === "skip") continue;
    // A paragraph wrapped by hand is one line: "we will not use\nNode 20".
    let end = first.end;
    while (first.kind !== "heading" && i + 1 < lines.length && lines[i + 1].kind === "text") {
      const length = lines[i].end - lines[i].start;
      const next = text.slice(lines[i + 1].start, lines[i + 1].end).trimStart();
      const carried = length >= 60 || CARRIES_ON.test(next) || LEFT_OPEN.test(text.slice(Math.max(lines[i].start, lines[i].end - 14), lines[i].end));
      if (!carried) break;
      i++;
      end = lines[i].end;
    }
    let start = first.start;
    for (let at = start; at < end; at++) {
      const c = text[at];
      if (c !== "." && c !== "!" && c !== "?" && c !== ";") continue;
      if (at + 1 < end && !isSpace(text[at + 1]) && text[at + 1] !== ")") continue;
      if (c === ".") {
        let from = at;
        while (from > start && at - from < 8 && !isSpace(text[from - 1]) && text[from - 1] !== "(") from--;
        if (ABBREVIATIONS.has(text.slice(from, at))) continue;
      }
      add(start, at + 1);
      start = at + 1;
    }
    add(start, end);
  }
  return sentences;
}

// A short line is joined to the next one only when a word says that it goes on.
const CARRIES_ON = /^(?:and|or|but|nor|not|than|of|from|to|for|with|because|since|as|in|on|which|that|is|are|instead|by|at)(?![a-z])/;
const LEFT_OPEN = /(?:[,(]|\s(?:and|or|not|use|using|the|a|an|of|from|to|for|with|than|over|on|in|is|are|be|replace|drop|remove|reject))\s?$/;

// --- 3 to 6. Find -----------------------------------------------------------

const WORD_RUN = /[\p{L}\p{N}\p{M}]+/gu;

/** A name, its first run of letters and digits, and what stands before that: ".net" is "net" after one. */
type Name = { word: string; first: string; before: number };
function toName(word: string): Name {
  const found = [...word.matchAll(WORD_RUN)][0];
  return { word, first: found?.[0] ?? "", before: found?.index ?? 0 };
}

type Compiled = {
  license: boolean;
  names: Name[];
  ids: Name[];
  version: string | null;
  context: string[] | null;
  claim: string[] | null;
};

const compiled = new WeakMap<object, Compiled>();

function compile(entry: Matchable): Compiled {
  const known = compiled.get(entry.match);
  if (known && known.license === (entry.kind === "LICENSE")) return known;
  const list = (words: string[] | undefined) => {
    const kept = (words ?? []).slice(0, WORDS_MAX)
      .map((word) => lower(word.trim()))
      .filter((word) => word.length > 1 && word.length <= WORD_LENGTH_MAX);
    // The longest first, so "node.js" is tried before "node".
    return [...new Set(kept)].sort((a, b) => b.length - a.length);
  };
  const phrases = (words: string[] | undefined) => (words?.length ? list(words.map((word) => word.replace(/-/g, " "))) : null);
  const result: Compiled = {
    license: entry.kind === "LICENSE",
    names: list(entry.match.names).map(toName),
    ids: list(entry.match.ids).map(toName),
    version: entry.match.version?.trim().toLowerCase() || null,
    context: phrases(entry.match.context),
    claim: phrases(entry.match.claim),
  };
  compiled.set(entry.match, result);
  return result;
}

function findEntry(clean: Clean, sentences: Sentence[], words: Map<string, number>, entry: Compiled) {
  const { text } = clean;
  let best: { start: number; end: number } | null = null;
  const look = ({ word, first, before }: Name, isId: boolean) => {
    // Most names are nowhere in the text. Their first word says so without a scan.
    const from = words.get(first);
    if (from === undefined) return;
    // A word that is refused again and again must not cost a scan each time.
    let skipTo = 0;
    let checked: Sentence | null = null;
    for (let at = text.indexOf(word, Math.max(from - before, 0)); at !== -1; at = text.indexOf(word, Math.max(at + word.length, skipTo))) {
      if (best && at >= best.start) return;
      const end = isId ? idEnd(text, at, word) : nameEnd(text, at, word, entry);
      if (end === -1) continue;
      const sentence = sentenceAt(sentences, at);
      if (!sentence || end > sentence.end) continue;
      if (isRefused(text, sentence)) {
        skipTo = sentence.end;
        continue;
      }
      if (checked !== sentence) {
        const lacks = (phrases: string[] | null) => phrases !== null && !phrases.some((phrase) => phraseAt(text, phrase, sentence.start, sentence.end));
        if ((!isId && lacks(entry.context)) || lacks(entry.claim)) {
          skipTo = sentence.end;
          continue;
        }
        checked = sentence;
      }
      if (!isId && entry.context && !entry.context.some((phrase) => isBeside(text, sentence, at, end, phrase))) continue;
      if (movingOn(text, sentence, at, end, entry.version !== null)) continue;
      if (entry.license && entry.claim && !entry.claim.some((phrase) => saidOf(text, sentence, at, end, phrase))) continue;
      best = { start: at, end };
      return;
    }
  };
  for (const id of entry.ids) look(id, true);
  for (const name of entry.names) look(name, false);
  return best as { start: number; end: number } | null;
}

function sentenceAt(sentences: Sentence[], at: number) {
  let low = 0;
  let high = sentences.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const sentence = sentences[middle];
    if (at < sentence.start) high = middle - 1;
    else if (at >= sentence.end) low = middle + 1;
    else return sentence;
  }
  return null;
}

function touchedBefore(text: string, at: number) {
  const c = text[at - 1] ?? "";
  if (c === "-" || c === "_" || c === "$" || c === "@" || c === "#" || isWord(c)) return true;
  if (c === ".") return isWord(text[at - 2] ?? "");
  // "@types/node" is another package. "library/node" is the same image.
  if (c !== "/") return false;
  let from = at - 1;
  while (from > 0 && at - from < 60 && (isWord(text[from - 1]) || "-_.".includes(text[from - 1]))) from--;
  return text[from - 1] === "@";
}

/** A dot, slash or hyphen that joins the word to more of a name: "redis.conf", "redis-py". */
function touchedAfter(text: string, end: number) {
  const c = text[end] ?? "";
  if (c === "-" || c === "_" || isWord(c)) return true;
  return c === "." && isWord(text[end + 1] ?? "");
}

function idEnd(text: string, at: number, id: string) {
  const end = at + id.length;
  return touchedBefore(text, at) || touchedAfter(text, end) ? -1 : end;
}

// "Node 20 GB" and "20 nodes" are amounts.
const UNIT = /^\s?(?:[kmgt]i?b|ms|sec(?:onds?)?|min(?:utes?)?|hours?|days?|weeks?|months?|years?|users?|people|requests?|times|replicas?|percent|cores?|cpus?)(?![a-z0-9])/;

function nameEnd(text: string, at: number, name: string, entry: Compiled) {
  if (touchedBefore(text, at)) return -1;
  const after = at + name.length;
  const numbered = versionStart(text, after);
  if (!entry.version) {
    if (touchedAfter(text, after) || text[after] === "/" || text[at - 1] === "/") return -1;
    // "Redis 7.2 is BSD licensed" is true. Which versions changed is not ours to guess.
    if (entry.license && numbered !== -1) return -1;
    return after;
  }
  // "Node20". Not for an ordinary word, where a number may be joined to anything.
  const joined = numbered === after;
  if (joined && entry.context) return -1;
  if (numbered === -1 || !text.startsWith(entry.version, numbered)) return -1;
  let end = numbered + entry.version.length;
  while (text[end] === "." && (isDigit(text[end + 1] ?? "") || text[end + 1] === "x" || text[end + 1] === "*")) {
    end += 2;
    while (isDigit(text[end] ?? "")) end++;
  }
  const c = text[end] ?? "";
  const next = text[end + 1] ?? "";
  // "node20-pool-3", "node20.example.com" and "images/node20" are names of something else.
  if (joined && (c === "-" || c === "/" || text[at - 1] === "/" || (c === "." && isWord(next)))) return -1;
  if (isWord(c) || c === "_" || c === "%") return -1;
  if ((c === "," || c === "-" || c === "/" || c === "\u2013" || c === ".") && isDigit(next)) return -1;
  if (UNIT.test(text.slice(end, end + 12))) return -1;
  return end;
}

/**
 * Where a version that follows the name begins: joined to it, after one of
 * : @ -, or after spaces and perhaps "version", "versions" or "v".
 */
function versionStart(text: string, after: number) {
  if (isDigit(text[after] ?? "")) return after;
  let at = after;
  if (":@-".includes(text[at] ?? " ") && text[at]) {
    at++;
    if (text[at] === "v") at++;
  } else {
    at = pastSpaces(text, at);
    if (at === after) return -1;
    const word = text.startsWith("versions", at) ? 8 : text.startsWith("version", at) ? 7 : 0;
    if (word) {
      const next = pastSpaces(text, at + word);
      if (next === at + word) return -1;
      at = next;
    }
    if (text[at] === "v") at = pastSpaces(text, at + 1);
  }
  return isDigit(text[at] ?? "") ? at : -1;
}

function pastSpaces(text: string, from: number) {
  let at = from;
  while (at - from < 6 && isSpace(text[at] ?? "")) at++;
  return at;
}

/** The phrase in the sentence, as whole words. Hyphens count as spaces; a plural counts. */
function phraseAt(text: string, phrase: string, from: number, to: number) {
  const head = phrase.split(" ", 1)[0];
  for (let at = text.indexOf(head, from); at !== -1 && at < to; at = text.indexOf(head, at + 1)) {
    const before = text[at - 1] ?? "";
    if (isWord(before) || before === "-" || before === "_") continue;
    let i = 0;
    while (i < phrase.length && (text[at + i] === phrase[i] || (phrase[i] === " " && (text[at + i] === "-" || isSpace(text[at + i] ?? ""))))) i++;
    let end = at + i;
    if (i === phrase.length) {
      if (text[end] === "s") end++;
    } else if (i === phrase.length - 1 && phrase.endsWith("y") && text.startsWith("ies", end)) end += 3;
    else continue;
    if (end <= to && !isWord(text[end] ?? "") && text[end] !== "_") return { start: at, end };
  }
  return null;
}

/**
 * A word that says what an ordinary word means stands beside it: "the request
 * package", "Earmark, our Markdown library". In "the pull request changes
 * package.json" the two have nothing to do with each other.
 */
function isBeside(text: string, sentence: Sentence, at: number, end: number, phrase: string) {
  const joined = (from: number, to: number) => {
    const words = wordsIn(text, from, to);
    return words.length <= BESIDE && !words.includes("and") && !words.includes("or");
  };
  if (COMPOUND.test(text.slice(Math.max(sentence.start, at - 10), at))) return false;
  // "package.json" is a file, not a package.
  const isFile = (to: number) => text[to] === "." && isWord(text[to + 1] ?? "");
  const last = Math.min(sentence.end, end + 80);
  for (let found = phraseAt(text, phrase, Math.max(sentence.start, at - 80), at); found; found = phraseAt(text, phrase, found.end, at)) {
    if (!isFile(found.end) && joined(found.end, at)) return true;
  }
  for (let found = phraseAt(text, phrase, end, last); found; found = phraseAt(text, phrase, found.end, last)) {
    if (!isFile(found.end) && joined(end, found.start)) return true;
  }
  return false;
}
const BESIDE = 3;
// "A dependency-bump pull request" is not about the package request.
const COMPOUND = /(?:^|[^a-z])(?:pull|merge|change|feature|access|support|http|api)\s$/;

// --- 6. The claim -----------------------------------------------------------

// "Redis is BSD licensed" states the licence of Redis. "Redis for sessions,
// with an open source client" does not. So between the name and the claim there
// may be only these words, and a verb must belong to the name.
const FILLER = new Set(["a", "an", "the", "fully", "still", "free", "permissively", "permissive", "truly", "also", "completely", "and", "licensed", "released", "available", "under", "its", "real", "both", "all", "genuinely", "currently", "entirely", "published", "distributed", "offered", "3", "clause", "mature"]);
const LINK = new Set(["is", "s", "has", "remains", "stays", "being", "staying", "keeps", "carries", "as", "having", "comes", "ships"]);
const SUBJECT = new Set(["it", "which", "that", "license", "licence", "licensing", "and", "because", "code"]);
const OF_NAME = new Set(["license", "licence", "licensed", "of", "the", "for", "tool", "tools", "such", "as", "like", "version", "database", "software", "store", "cache", "engine", "product", "project", "and", "free"]);

function saidOf(text: string, sentence: Sentence, at: number, end: number, phrase: string) {
  const from = Math.max(sentence.start, at - 120);
  const to = Math.min(sentence.end, end + 160);
  const after = phraseAt(text, phrase, end, to);
  if (after) {
    const words = wordsIn(text, end, after.start);
    while (words.length && FILLER.has(words[words.length - 1])) words.pop();
    if (!words.length) return true;
    const verb = words.pop() as string;
    if (LINK.has(verb) || verb === "its") {
      if (!words.length || SUBJECT.has(words[words.length - 1])) return true;
    }
  }
  const before = phraseAt(text, phrase, from, at);
  return before !== null && wordsIn(text, before.end, at).every((word) => OF_NAME.has(word));
}

// Letters and digits, with the apostrophe kept apart: "it's" is "it", "s".
function wordsIn(text: string, from: number, to: number): string[] {
  return text.slice(from, to).match(/[\p{L}\p{N}]+/gu) ?? [];
}

// --- 4 and 7. What drops a sentence -----------------------------------------

const REFUSAL = new Set([
  // refusal
  "not", "never", "cannot", "nor", "neither", "nobody", "none", "dont", "doesnt", "didnt", "isnt", "arent", "wasnt", "wont", "cant", "reject", "rejects", "rejected", "rejecting",
  "drop", "drops", "dropped", "dropping", "remove", "removes", "removed", "removing", "removal", "ditch", "ditched", "ditching", "against", "forbid", "forbidden", "ban", "banned", "delete", "deletes", "deleted", "deleting",
  // comparison
  "unlike", "versus", "vs", "instead", "compared", "alternative", "alternatives", "considered", "evaluated",
  // replacement
  "replace", "replaces", "replaced", "replacing", "replacement", "retire", "retired", "retiring", "decommission", "decommissioned", "uninstall", "supersedes", "superseded",
  // history
  "previously", "formerly", "originally", "was", "were", "had", "measured", "benchmark", "benchmarks", "benchmarked", "did", "ran", "tried", "stopped", "leftover", "leftovers", "failed", "broke",
  // the writer already knows
  "deprecated", "unmaintained", "unsupported", "abandoned", "discontinued", "archived", "eol", "ended", "expired", "obsolete", "outdated", "dead", "fail", "fails",
  // a supposition
  "if", "unless", "whether", "would",
]);

const REFUSAL_PAIRS = new Set([
  "no longer", "no more", "goes away", "go away", "going away", "went away",
  "rather than", "moved from", "move from", "moving from", "moved off", "move off", "moving off", "away from", "migrate from", "migrated from", "migrating from", "migration from", "migrate off", "migrating off",
  "switch from", "switched from", "switching from", "upgrade from", "upgraded from", "upgrading from", "ruled out", "phase out", "phasing out", "phased out", "rid of", "of life", "of support", "of lts", "place of", "end support", "ends support", "get off", "getting off",
]);

const PASSIVE = new Set(["is", "are", "be", "being", "been", "get", "gets", "s", "re"]);

export function isRefused(text: string, sentence: Sentence) {
  if (sentence.refused !== undefined) return sentence.refused;
  sentence.refused = false;
  let last = "";
  let beforeLast = "";
  for (const found of text.slice(sentence.start, sentence.end).matchAll(/[\p{L}\p{N}]+(?:['\u2019]t(?![\p{L}\p{N}]))?/gu)) {
    const word = found[0];
    const next = text[sentence.start + found.index + word.length];
    const dropIn = word === "drop" && next === "-";
    // "is used to store sessions" is use; "we used to run" is history.
    const usedTo = word === "to" && last === "used" && !PASSIVE.has(beforeLast);
    if ((REFUSAL.has(word) && !dropIn) || usedTo || /['\u2019]t$/.test(word) || REFUSAL_PAIRS.has(`${last} ${word}`)) {
      sentence.refused = true;
      break;
    }
    beforeLast = last;
    last = word;
  }
  return sentence.refused;
}

const LEAVING = new Set(["from", "over", "than", "off", "since", "before", "after", "until", "till", "beyond", "below", "above", "past", "without", "avoid", "avoiding", "leave", "leaving", "stop", "stopped", "minimum", "min", "least", "outgrown", "outgrew"]);
const ON_THE_WAY = new Set(["the", "a", "an", "our", "using", "on", "to", "of", "is", "running", "official", "version", "old", "with"]);
const BUILT_FROM = new Set(["built", "build", "builds", "building", "based", "derived", "inherit", "inherits", "start", "starts", "pull", "pulls", "image", "images"]);
// A plus touches the version: "20+" is a range, "ESLint 9 + Prettier" is two tools.
const LATER = /^(?:\+|\slts\+|[\s,(]{0,4}(?:lts\s)?(?:(?:or|and|&)\s(?:later|newer|above|up|upwards?|higher|greater|beyond|over|more\srecent|older|earlier|below)|onwards?|upwards?|minimum|is\s(?:the|our|a)\sminimum|at\s(?:a\s)?minimum|as\s(?:a|the)\sminimum|at\sleast)(?![a-z]))/;
const NEXT = /^[\s,]{0,3}(?:\u2192|->|=>|(?:lts\s)?to\s(?:[a-z.]{1,20}\s)?v?\d|through\s|\u2013\s?\d|-\s\d)/;

/** An open range, a step from one version to the next, or a comparison beside the hit. */
function movingOn(text: string, sentence: Sentence, at: number, end: number, versioned: boolean) {
  const tail = text.slice(end, Math.min(sentence.end, end + 48));
  // "Pin redis-stack to 7.4" is a choice. "Node 20 to 24" is a step away.
  if (versioned && (LATER.test(tail) || NEXT.test(tail))) return true;
  const head = text.slice(Math.max(sentence.start, at - 60), at);
  if (/(?:[<>^~\u2265\u2264]=?)\s?$/.test(head)) return true;
  const words = wordsIn(head, 0, head.length);
  // "No service may use TSLint" refuses it. "Use TSLint, no extra rules" does not.
  if (words.includes("no")) return true;
  while (words.length && ON_THE_WAY.has(words[words.length - 1])) words.pop();
  const last = words.pop();
  if (!last || !LEAVING.has(last)) return false;
  return !(last === "from" && BUILT_FROM.has(words.pop() ?? ""));
}
