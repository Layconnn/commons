#!/usr/bin/env node
// Checks one public repository against the premises, for the curator.
//
//   node scripts/check-repository.mjs owner/repo
//   node scripts/check-repository.mjs owner/repo --out hits.json
//   node scripts/check-repository.mjs owner/repo --commit <sha> --premises <folder>
//
// Every hit is UNREVIEWED. Half of the raw hits in our own test were false, so a
// person reads each one before it is shown to anybody. The command reads
// through api.github.com and registry.npmjs.org with your own `gh` sign-in. It
// never runs code from the repository, never contacts anyone, and writes only
// to the screen or to the new file named with --out.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { tsImport } from "tsx/esm/api";

const here = fileURLToPath(new URL("..", import.meta.url));
const USAGE = "Usage: node scripts/check-repository.mjs owner/repo [--out file.json] [--commit sha] [--premises folder]";

// Text from a repository must not move the cursor, change colours or reorder a line.
const plain = (text) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, " ");

function stop(message) {
  console.error(plain(message));
  process.exit(1);
}

function signIn() {
  for (const command of ["gh", "C:\\Program Files\\GitHub CLI\\gh.exe"]) {
    try {
      return execFileSync(command, ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      // Not installed here, or not signed in: try the next place.
    }
  }
  return stop("Sign in to GitHub first: gh auth login");
}

async function readPremises(folder) {
  const names = existsSync(folder) ? readdirSync(folder).filter((name) => /^P-\d+\.json$/.test(name)) : [];
  if (names.length) return names.map((name) => JSON.parse(readFileSync(join(folder, name), "utf8"))).filter((premise) => premise.answer === "NO_LONGER");
  console.log(`No premise files in ${plain(folder)}: using the sample register of the tests.\n`);
  const { FIXTURE_ENTRIES } = await tsImport("../lib/premises/match/fixtures/entries.ts", import.meta.url);
  return FIXTURE_ENTRIES.filter((premise) => premise.answer === "NO_LONGER");
}

let options;
try {
  options = parseArgs({ allowPositionals: true, options: { out: { type: "string" }, commit: { type: "string" }, premises: { type: "string" } } });
} catch (error) {
  stop(`${error.message}\n${USAGE}`);
}
const { values, positionals } = options;

const { createClient, parseRepository, ReadError, readRepository } = await tsImport("../lib/premises/match/read-repository.ts", import.meta.url);
const { checkRepository } = await tsImport("../lib/premises/match/repo.ts", import.meta.url);

const target = positionals.length === 1 ? parseRepository(positionals[0]) : null;
if (!target) stop(USAGE);
if (values.commit && !/^[0-9a-f]{7,40}$/.test(values.commit)) stop("--commit needs a commit's id, 7 to 40 characters");
if (values.out && existsSync(values.out)) stop(`${values.out} exists already. Name a new file.`);

try {
  const premises = await readPremises(values.premises ? resolve(values.premises) : join(here, "premises"));
  const reading = await readRepository(createClient({ token: signIn() }), target, values.commit);
  const hits = checkRepository({ owner: reading.owner, files: reading.files, premises, upstream: reading.upstream });

  console.log(`${plain(reading.repository)} at ${reading.commit.slice(0, 10)}: ${reading.files.length} files read, ${premises.length} premises.`);
  for (const note of reading.notes) console.log(`Note: ${plain(note)}`);
  for (const hit of hits) {
    const number = hit.premise === null ? "no premise" : `P-${String(hit.premise).padStart(4, "0")}`;
    console.log(`\nUNREVIEWED  ${plain(hit.path)}:${hit.line}  ${hit.basis}${hit.maybeOnPurpose ? "  (in a test matrix: may be on purpose)" : ""}`);
    console.log(`  ${number}: ${plain(hit.what)}  [rule: ${hit.rule}]`);
    console.log(`  ${plain(hit.evidence)}`);
    if (hit.also.length) console.log(`  also ${hit.also.slice(0, 5).map(plain).join(", ")}${hit.also.length > 5 ? ` and ${hit.also.length - 5} more` : ""}`);
  }
  console.log(hits.length
    ? `\n${hits.length} unreviewed. Read each one before you show it to anybody.`
    : "\nNo hits. That means only that these rules found nothing.");

  if (values.out) {
    const found = { repository: reading.repository, commit: reading.commit, readOn: new Date().toISOString().slice(0, 10), review: "UNREVIEWED", notes: reading.notes, hits };
    writeFileSync(values.out, `${JSON.stringify(found, null, 2)}\n`, { flag: "wx" });
    console.log(`Written to ${values.out}`);
  }
} catch (error) {
  // Our own messages only: an unexpected one could hold an address or an answer.
  stop(error instanceof ReadError || error?.name === "ReadError" ? error.message : `The check could not finish (${error?.name ?? "error"}${error?.code ? `, ${error.code}` : ""}).`);
}
