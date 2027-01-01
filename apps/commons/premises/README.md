# Premise files

One file for each public fact that engineering decisions rest on, `P-0031.json` for number 31. The format is `lib/premises/schema.ts`; `lib/premises/files.test.ts` checks every file.

**These files are drafts.** They become public only when the curator publishes them in the app, one at a time. Merging a file confirms nothing. After that the answer lives in the database, and editing `answer` here changes nothing.

## Adding one

1. Open the primary source yourself: the project's own release schedule, notice, registry entry or license file. Take the fact, the day and the address from it, never from memory or from a list someone else keeps.
2. Take the next free number and add it with the statement to `numbers.json`. A number is never removed or given to another statement. `null` holds a number back.
3. Write the sentences in your own words. Put the source's words only under `evidence`, copied exactly.
4. `changedOn` is for a day that the source gives. If it gives only a month, or nothing, use `knownBy`, the day we saw it, and put the month in `history`.
5. Record every turn in `history`, with an `answer` on each, when a fact changed back.
6. An archived repository is not enough. Quote a notice, a deprecation or an advisory too, and look for a newer release that contradicts it.
7. Write at least three sentences that the matching must find and three that it must leave alone.
8. A second reader checks the file from the source alone and is named in `review.verifiedBy`.
9. Run `pnpm exec vitest run lib/premises -u` in `apps/commons`. It rewrites `index.ts`, which bundles the files. Commit both.

`holds` premises need a `check`, and the build fails once their end date has passed: then update the file, as the curator does in the app.

## Held back

- **P-0067, Earmark is maintained.** Every release up to 1.4.49 was marked "no longer maintained" on Hex in June 2026, but its author published 1.4.50 on 24 November 2026 without that mark. The source contradicts itself, so there is no file.
- **P-0003** (PostgreSQL license) and **P-0054** (Valkey license) are planned and wait for daily checks.
