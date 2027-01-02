// The 29 false hits of the 20-repository test of 1 January 2027, written as the
// sentences a person could have typed (FRD, FR-66). No project is named.
//
// `match` is the premise that would have to exist for the hit. It is null where
// the register itself refuses the premise: an archive without a notice, a
// project that moved, one bad release, or a project's own archived repository.
import type { Kind, Match } from "../text";

/** `right`: another premise that the same sentence does rely on. */
export type FalseHit = { rule: string; text: string; match: Match | null; kind?: Kind; right?: number };

const php = (version: string): Match => ({ names: ["upstream php"], version });
const node18: Match = { names: ["node", "node.js"], version: "18" };
const terraform: Match = { names: ["terraform"], claim: ["open source"] };
const redis: Match = { names: ["redis"], claim: ["bsd", "open source"] };

export const FALSE_HITS: FalseHit[] = [
  { rule: "only cited, and it moved", text: "The header format follows the mail server's documentation at https://github.com/example/mailer.", match: { ids: ["mailer"] } },
  { rule: "only cited", text: "Naming follows the [style guide](https://github.com/example/api-style-guide).", match: { ids: ["api-style-guide"] } },
  { rule: "replaced", text: "We move away from elm-community/elm-time to elm/time.", match: { ids: ["elm-time"] } },
  { rule: "only cited", text: "The fields come from the shared spec, see https://github.com/example/crd-spec.", match: { ids: ["crd-spec"] } },
  { rule: "rejected", text: "kubernetes-external-secrets is deprecated by its authors, so it is out.", match: { ids: ["kubernetes-external-secrets"] } },
  { rule: "only cited", text: "Ideas were taken from https://github.com/example/phparch.", match: { ids: ["phparch"] } },
  { rule: "own repository", text: "The server package moves from its own repository into the workspace.", match: null },
  { rule: "own repository", text: "The interface package moves from its own repository into the workspace.", match: null },
  { rule: "own repository", text: "The website moves from its own repository into the workspace.", match: null },
  { rule: "commented out", text: "```yaml\n# uses: example/action-upterm@v1\n```", match: { ids: ["action-upterm"] } },
  { rule: "moved, not ended", text: "Errors are printed with ariadne 0.6.0.", match: null },
  { rule: "finished library", text: "Panics are reported with console_error_panic_hook 0.1.7.", match: null },
  { rule: "finished library", text: "Shared regular expressions use lazy_static.", match: null },
  { rule: "one bad release", text: "Component tests use jest-dom ^6.6.3.", match: null },
  { rule: "one bad release", text: "The React package tests with jest-dom ^6.6.3.", match: null },
  { rule: "open lower bound", text: "The client supports \"node\": \">=18\".", match: node18 },
  { rule: "open lower bound", text: "The core package needs Node >= 18.", match: node18 },
  { rule: "open lower bound", text: "The gem requires Ruby >= 3.1.", match: { names: ["ruby"], version: "3.1" } },
  { rule: "open lower bound", text: "Deployment needs Terraform >= 1.5.", match: { names: ["terraform"], version: "1.5" } },
  { rule: "the system's own copy", text: "CI tests PHP 7.3, the version Debian 10 ships.", match: php("7.3") },
  { rule: "the system's own copy", text: "CI tests PHP 8.2, the version Debian 12 ships.", match: php("8.2") },
  { rule: "a measurement", text: "The index was measured on MongoDB 4.2.8 with a million events.", match: { names: ["mongodb"], version: "4.2" } },
  { rule: "history", text: "The library previously targeted .NET 5.", match: { names: [".net"], version: "5" } },
  { rule: "amended later", text: "The pin to OpenSearch 1.3.x is replaced by 3.5.", match: { names: ["opensearch"], version: "1.3" } },
  { rule: "history", text: "The old bundle had been written for PHP 7.", match: { names: ["php"], version: "7" } },
  { rule: "licence not stated", text: "Modules need terraform >= 1.17.3.", match: terraform, kind: "LICENSE" },
  { rule: "licence not stated", text: "The deployment uses Terraform to create the cluster.", match: terraform, kind: "LICENSE" },
  { rule: "licence not stated", text: "The example starts redis-stack-server 7.4.", match: redis, kind: "LICENSE", right: 72 },
  { rule: "licence not stated", text: "The relay keeps its state in redis:8.8.0.", match: redis, kind: "LICENSE" },
];
