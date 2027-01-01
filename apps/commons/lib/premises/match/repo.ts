// The rules of the curator's repository check, carried over from the
// 20-repository test of 1 January 2027, where half of the raw hits were false
// (Public Premises TDD, "Reviewed examples and the command").
//
// Pure: files and facts in, hits out. `read-repository.ts` does the reading.
// Everything in a repository is data. Nothing here runs or follows it.

import { isManifest, readUses, type Use } from "./manifests";
import { satisfies, staysWithin } from "./ranges";
import { cleanText, findPremises, isRefused, type Matchable, splitSentences } from "./text";

/** Package names by registry and images, as a premise file may give them. */
export type RepositoryNames = { npm?: string[]; cargo?: string[]; gem?: string[]; hex?: string[]; pypi?: string[]; nuget?: string[]; composer?: string[]; docker?: string[] };

export type RepoPremise = Matchable & { statement: string; repository?: RepositoryNames | null };

export type RepoFile = { path: string; text: string };

/** What a registry or GitHub says about a package, as `npm:request`, or a repository, as `github:owner/name`. */
export type Upstream = {
  /** Every release, with its deprecation. */
  releases?: { version: string; deprecated: boolean }[];
  archived?: boolean;
  /** The project itself says that it has ended. */
  notice?: string | null;
  /** A public advisory says so. */
  advisory?: string | null;
  /** It carries on somewhere else. */
  moved?: boolean;
};

export type RepoHit = {
  /** FR-56: what the evidence shows, never "decided". */
  basis: "names" | "depends on" | "mentions";
  /** The premise's number, or null for a deprecated or archived package without a premise. */
  premise: number | null;
  what: string;
  rule: string;
  path: string;
  line: number;
  evidence: string;
  /** Other places with the same hit. */
  also: string[];
  /** A version list in a test matrix. */
  maybeOnPurpose: boolean;
};

const RECORD_MAX = 300_000;

const RECORD = /(?:^|\/)(?:adrs?|decisions?|decision-records?|architecture-decisions?)\/(?:[^/]+\/){0,3}[^/]+\.(?:md|markdown|mdx)$/i;
const NOT_A_RECORD = /(?:^|\/)(?:readme|index|template|0000-template)[^/]*$/i;

export const isRecord = (path: string) => RECORD.test(path) && !NOT_A_RECORD.test(path) && !/(?:^|\/)(?:node_modules|vendor|third_party)\//.test(path);
export const isReadPath = (path: string) => isRecord(path) || isManifest(path);

const CLOSED = /^(?:superseded|rejected|deprecated|withdrawn|replaced|abandoned|obsolete)\b/;

/** A record that was replaced or turned down holds nothing that is relied on. */
export function isClosedRecord(path: string, text: string) {
  if (/[.-](?:superseded|rejected|deprecated|withdrawn)\.\w+$/i.test(path)) return true;
  const lines = text.slice(0, 8_000).split(/\r?\n/, 80).map((line) => line.toLowerCase().replace(/[*_`#>|[\]]/g, " ").trim());
  for (let i = 0; i < lines.length; i++) {
    const inline = /^(?:- )?status\s*:?\s*(.*)$/.exec(lines[i]);
    if (!inline) continue;
    const status = inline[1] || lines.slice(i + 1).find((line) => line) || "";
    return CLOSED.test(status.replace(/^["'\s-]+/, ""));
  }
  return false;
}

/** Where the record's later changes begin, or -1. */
function amendmentStart(text: string) {
  const found = /^(?:#{1,6}\s|\*\*)[^\n]{0,80}?\b(?:amend(?:ed|ment)|addendum|update[ds]?|revision|revised)\b/im.exec(text);
  return found ? found.index : -1;
}

export function checkRepository(input: {
  owner: string;
  files: RepoFile[];
  premises: RepoPremise[];
  upstream?: Record<string, Upstream>;
}): RepoHit[] {
  const { owner, files, premises } = input;
  const upstream = new Map(Object.entries(input.upstream ?? {}));
  const hits: RepoHit[] = [];
  const uses = files.filter((file) => !isRecord(file.path)).flatMap((file) => readUses(file.path, file.text).map((found) => ({ ...found, path: file.path })));
  // A system such as Debian looks after its own copy of PHP after upstream stops.
  const onSystem = uses.some((found) => found.ecosystem === "docker" && SYSTEMS.test(found.name))
    || files.some((file) => isRecord(file.path) && /\b(?:debian|ubuntu|rhel|centos) \d/i.test(file.text.slice(0, RECORD_MAX)));
  const readable = premises.filter((premise) => !(onSystem && isUpstreamOnly(premise)));

  for (const found of uses) {
    const at = { path: found.path, line: found.line, evidence: found.evidence, also: [], maybeOnPurpose: found.matrix };
    const basis = found.ecosystem === "docker" || found.ecosystem === "runtime" ? "names" as const : "depends on" as const;
    const relied = readable.filter((premise) => usesPremise(found, premise));
    for (const premise of relied) hits.push({ basis, premise: premise.number, what: premise.statement, rule: "premise", ...at });
    if (relied.length || basis === "names") continue;
    const ended = packageEnded(found, upstream.get(`${found.ecosystem}:${found.name}`));
    if (ended) hits.push({ basis, premise: null, what: `${found.name}: ${ended.what}`, rule: ended.rule, ...at });
  }

  for (const file of files) {
    if (!isRecord(file.path) || isClosedRecord(file.path, file.text)) continue;
    const text = file.text.slice(0, RECORD_MAX);
    const amended = amendmentStart(text);
    const later = amended === -1 ? "" : text.slice(amended).toLowerCase();
    const at = (start: number) => ({ path: file.path, ...lineOf(text, start), also: [], maybeOnPurpose: false });
    for (const hit of findPremises(text, readable, RECORD_MAX)) {
      const premise = readable.find((one) => one.number === hit.number) as RepoPremise;
      const names = [...(premise.match.names ?? []), ...(premise.match.ids ?? [])];
      // An amendment that speaks of the same thing has the last word.
      if (amended > hit.start && names.some((name) => later.includes(name.toLowerCase()))) continue;
      hits.push({ basis: "mentions", premise: premise.number, what: premise.statement, rule: "premise", ...at(hit.start) });
    }
    for (const link of chosenLinks(text, owner)) {
      const ended = archiveEnded(upstream.get(`github:${link.repository}`));
      if (ended) hits.push({ basis: "mentions", premise: null, what: `${link.repository}: ${ended}`, rule: "archived, with a notice", ...at(link.start) });
    }
  }
  return group(hits);
}

const SYSTEMS = /(?:^|\/)(?:debian|ubuntu|centos|rockylinux|almalinux|redhat\/\w+)$/;
// "Upstream PHP 8.2 …", or "PHP 8.1 gets security fixes from the PHP project".
const isUpstreamOnly = (premise: RepoPremise) => /^upstream\s|\bfrom the [^.]{1,40} (?:project|team)$/i.test(premise.statement);

function usesPremise(found: Use, premise: RepoPremise) {
  // Using a product says nothing about why. Only a record can state a licence.
  if (premise.kind === "LICENSE") return false;
  const { version, context } = premise.match;
  const names = (premise.match.names ?? []).map((name) => name.toLowerCase().replace(/^upstream /, ""));
  const ids = (premise.match.ids ?? []).map((id) => id.toLowerCase());
  const name = found.name.toLowerCase();

  if (found.ecosystem === "docker") {
    const tag = found.range?.toLowerCase() ?? "";
    // "python:3.12-bullseye" names the system as well.
    if (tag && ids.some((id) => tag.split("-").includes(id))) return true;
    const images = premise.repository?.docker?.map((one) => one.toLowerCase()) ?? names.map((one) => one.replace(/\s/g, "-"));
    if (!images.some((one) => name === one || name.endsWith(`/${one}`)) && !ids.includes(name.slice(name.lastIndexOf("/") + 1))) return false;
    return !version || tagIs(tag, version);
  }
  if (found.ecosystem === "runtime") return version !== undefined && names.includes(name) && staysWithin(found.range, version, "runtime");
  const listed = premise.repository?.[found.ecosystem]?.some((one) => one.toLowerCase() === name);
  // An ordinary word such as "request" is a package only where the premise says so.
  const named = listed || ids.includes(name) || (!context && version !== undefined && names.includes(name));
  return named && (!version || staysWithin(found.range, version, found.ecosystem));
}

function tagIs(tag: string, version: string) {
  const plain = tag.replace(/^v/, "");
  return plain.startsWith(version) && !/^\d/.test(plain.slice(version.length)) && !/^\.?\d*\+/.test(plain.slice(version.length));
}

function packageEnded(found: Use, facts: Upstream | undefined): { what: string; rule: string } | null {
  if (!facts) return null;
  if (facts.releases && found.range) {
    // One bad release does not end a package: every release the range allows must be deprecated.
    const allowed = facts.releases.filter((release) => satisfies(release.version, found.range as string));
    if (allowed.length && allowed.every((release) => release.deprecated)) return { what: "every release in the range is deprecated", rule: "deprecated" };
  }
  const ended = archiveEnded(facts);
  return ended ? { what: ended, rule: "archived, with a notice" } : null;
}

/** An archive alone is not an end: small libraries are finished, and projects move. */
function archiveEnded(facts: Upstream | undefined) {
  if (!facts?.archived || facts.moved) return null;
  if (facts.advisory) return `archived, and an advisory says it is unmaintained (${facts.advisory})`;
  return facts.notice ? "archived, and its own notice says it has ended" : null;
}

const LINK = /https:\/\/github\.com\/([A-Za-z0-9][\w-]{0,38})\/([\w.-]{1,100})/g;
const CHOOSES = /\b(?:use|uses|using|adopt|adopts|choose|chose|chosen|pick|picked|select|selected|depend|depends|rely|relies|install|installs|run|runs|deploy|deploys)\b/;

/** GitHub links in sentences that choose something, except to the owner's own repositories. */
export function chosenLinks(text: string, owner: string): { repository: string; start: number }[] {
  const clean = cleanText(text.slice(0, RECORD_MAX));
  const links = [...text.slice(0, RECORD_MAX).matchAll(LINK)].slice(0, 500);
  if (!links.length) return [];
  const found = new Map<string, number>();
  let next = 0;
  for (const sentence of splitSentences(clean)) {
    while (next < links.length && links[next].index < sentence.start) next++;
    for (; next < links.length && links[next].index < sentence.end; next++) {
      const repository = `${links[next][1]}/${links[next][2].replace(/(?:\.git)?\.*$/, "")}`.toLowerCase();
      if (links[next][1].toLowerCase() === owner.toLowerCase() || found.has(repository)) continue;
      if (isRefused(clean.text, sentence) || !CHOOSES.test(clean.text.slice(sentence.start, Math.min(sentence.end, sentence.start + 2_000)))) continue;
      found.set(repository, links[next].index);
    }
  }
  return [...found].map(([repository, start]) => ({ repository, start }));
}

function lineOf(text: string, start: number) {
  let line = 1;
  let from = 0;
  for (let at = text.indexOf("\n"); at !== -1 && at < start; at = text.indexOf("\n", at + 1)) {
    line++;
    from = at + 1;
  }
  const end = text.indexOf("\n", start);
  return { line, evidence: text.slice(from, end === -1 ? text.length : end).trim().slice(0, 200) };
}

/** One hit for each fact and basis, records first and test matrices last. */
function group(hits: RepoHit[]) {
  const groups = new Map<string, RepoHit>();
  const sorted = [...hits].sort((a, b) => Number(a.maybeOnPurpose) - Number(b.maybeOnPurpose));
  for (const hit of sorted) {
    const key = `${hit.premise ?? hit.what}|${hit.basis === "mentions"}`;
    const first = groups.get(key);
    if (first) first.also.push(`${hit.path}:${hit.line}`);
    else groups.set(key, { ...hit, also: [] });
  }
  const order = (hit: RepoHit) => (hit.maybeOnPurpose ? 2 : hit.basis === "mentions" ? 0 : 1);
  return [...groups.values()].sort((a, b) => order(a) - order(b));
}
