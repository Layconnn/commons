// The 59 hits of the 20-repository test of 1 January 2027, as files: 6 worth
// acting on, 8 already known, 16 minor and 29 false. No project is named: folder
// names that would name one are changed, and sentences from records are reworded.
//
// `text` is the part of the file around the hit and `at` the line of the hit in
// it. The test puts blank lines before it, so the hit is on its real line.
import type { RepoPremise, Upstream } from "../repo";
import type { Kind, Match } from "../text";
import { FIXTURE_ENTRIES } from "./entries";

export type RepositoryCase = {
  was: "act" | "known" | "minor" | "false";
  path: string;
  line: number;
  text: string;
  at?: number;
  /** Numbers in the first register, or a premise made for this case. */
  premise: number | RepoPremise | null;
  upstream?: Record<string, Upstream>;
  /** Another file of the same repository that the rule needs. */
  beside?: { path: string; text: string };
  /** What the rules do with it. A `false` hit is always dropped. */
  kept: boolean;
  why?: string;
};

const made = (statement: string, match: Match, kind: Kind = "END_OF_SUPPORT", repository?: RepoPremise["repository"]): RepoPremise => ({ number: 900, statement, kind, match, repository });
const npm = (name: string, range: string) => `{\n  "devDependencies": {\n    "${name}": "${range}"\n  }\n}`;
const gone = (version: string, more: string[] = []): Upstream => ({ releases: [{ version, deprecated: true }, ...more.map((one) => ({ version: one, deprecated: false }))] });
const ended: Upstream = { archived: true, notice: "This project is no longer maintained." };
const archivedOnly: Upstream = { archived: true };

export const ALL_PREMISES: RepoPremise[] = FIXTURE_ENTRIES.filter((entry) => entry.answer === "NO_LONGER");

export const REPOSITORY_CASES: RepositoryCase[] = [
  // Worth acting on
  { was: "act", path: "docs/decisions/039-container-runtime.proposed.md", line: 95, text: "- Runtime stage: gcr.io/distroless/nodejs22-debian12:nonroot", premise: 71, kept: true },
  { was: "act", path: "adr/010-optimizer-packaging.md", line: 4, text: "The optimizer gem depends on numo-narray-alt (~> 0.9) and numo-tiny_linalg (~> 0.4).", premise: 68, kept: true },
  { was: "act", path: "docs/architecture/decisions/0046-access-management.md", line: 150, text: "The site compiles curated Markdown with Earmark.", premise: 67, kept: true },
  { was: "act", path: "compose.example.yml", line: 121, text: "services:\n  redis:\n    image: redis/redis-stack-server:7.4.0-v7", at: 3, premise: 72, kept: true },
  { was: "act", path: "components/tls/Cargo.toml", line: 21, text: '[dependencies]\nrustls-pemfile = "2"', at: 2, premise: 66, kept: true },
  { was: "act", path: ".github/workflows/beta.yml", line: 47, text: "jobs:\n  build:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: '20'", at: 6, premise: 60, kept: true },

  // True, and already known to the project
  { was: "known", path: "pyproject.toml", line: 41, text: '[project]\ndependencies = [\n  "mkdocs-bibtex>=4.4.0",\n]', at: 3, premise: null, upstream: { "pypi:mkdocs-bibtex": ended }, kept: true },
  { was: "known", path: "pyproject.toml", line: 33, text: '[project]\ndependencies = [\n  "mkdocs-material>=9.6.18",\n]', at: 3, premise: null, upstream: { "pypi:mkdocs-material": { notice: "In maintenance mode." } }, kept: false, why: "not archived, and the range is open" },
  { was: "known", path: "policies/compiler/Cargo.toml", line: 23, text: '[dependencies]\nserde_yaml = "0.9"', at: 2, premise: 69, kept: true },
  { was: "known", path: "package.json", line: 111, text: npm("@storybook/test-runner", "~0.24.4"), at: 3, premise: null, upstream: { "npm:@storybook/test-runner": ended }, kept: true },
  { was: "known", path: "Library.Tests/Library.Tests.csproj", line: 4, text: "<Project>\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>", at: 3, premise: 61, kept: true },
  { was: "known", path: "docs/adr/0011-access-control.md", line: 18, text: "The supported production matrix is Debian 10 and Debian 11.", premise: 65, kept: true },
  { was: "known", path: "images/mongodb/Dockerfile", line: 4, text: "FROM ubuntu:14.04\nENV MONGO_VERSION 2.6.12", at: 2, premise: made("MongoDB 2.6 is supported", { names: ["mongodb", "mongo"], version: "2.6" }), kept: false, why: "a variable of the author's own is not read" },
  { was: "known", path: "docs/decisions/011-license-compliance.accepted.md", line: 31, text: "The hook runs license-checker with a list of allowed licenses.", premise: made("license-checker is maintained", { ids: ["license-checker"] }, "RETIRED"), kept: true },

  // True, but of low value
  { was: "minor", path: "docs/decisions/002-search-engine.accepted.md", line: 27, text: "- Elasticsearch: the first search engine, SSPL licensed since 7.11", premise: made("Elasticsearch has no open source license", { names: ["elasticsearch"], claim: ["sspl"] }, "LICENSE"), kept: false, why: "the words between the name and the license are not ones the rules know" },
  { was: "minor", path: "docker-compose.yml", line: 206, text: "services:\n  store:\n    image: mongo:5.0.32-focal", at: 3, premise: 63, kept: true },
  { was: "minor", path: ".github/workflows/release-update.yml", line: 253, text: "jobs:\n  release:\n    steps:\n      - uses: ruby/setup-ruby@v1\n        with:\n          ruby-version: 2.7", at: 6, premise: made("Ruby 2.7 gets security fixes", { names: ["ruby"], version: "2.7" }), kept: true },
  { was: "minor", path: "docker/relay/Dockerfile", line: 1, text: "FROM centos:8", premise: made("CentOS Linux 8 is supported", { names: ["centos"], version: "8" }), kept: true },
  { was: "minor", path: "docker-compose.yml", line: 35, text: "services:\n  database:\n    image: mariadb:10.6", at: 3, premise: 64, kept: true },
  { was: "minor", path: "package.json", line: 125, text: npm("eslint", "~9.28.0"), at: 3, premise: 62, kept: true },
  { was: "minor", path: "package.json", line: 51, text: npm("eslint", "^8.56.0"), at: 3, premise: made("ESLint 8 is supported", { names: ["eslint"], version: "8" }), kept: true },
  { was: "minor", path: "e2e/Browser.Tests/Browser.Tests.csproj", line: 4, text: "<Project>\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>", at: 3, premise: 61, kept: true },
  { was: "minor", path: "packages/server/package.json", line: 66, text: npm("json-ptr", "^3.1.1"), at: 3, premise: null, upstream: { "npm:json-ptr": gone("3.1.1") }, kept: true },
  { was: "minor", path: "package.json", line: 128, text: npm("depcheck", "^1.4.7"), at: 3, premise: null, upstream: { "npm:depcheck": ended }, kept: true },
  { was: "minor", path: "apps/website/package.json", line: 25, text: npm("@fortawesome/react-fontawesome", "^0.2.0"), at: 3, premise: null, upstream: { "npm:@fortawesome/react-fontawesome": gone("0.2.6", ["3.1.0"]) }, kept: true },
  { was: "minor", path: "docs/package.json", line: 30, text: npm("plausible-tracker", "^0.3.9"), at: 3, premise: null, upstream: { "npm:plausible-tracker": { ...gone("0.3.9"), archived: true } }, kept: true },
  { was: "minor", path: "relay/sources/daemon/Cargo.toml", line: 27, text: '[dependencies]\nhumantime = "2"', at: 2, premise: null, upstream: { "cargo:humantime": archivedOnly }, kept: false, why: "declared finished, without a notice that it ended" },
  { was: "minor", path: "test/output-integration/browser/package.json", line: 17, text: npm("puppeteer", "^23.9.0"), at: 3, premise: null, upstream: { "npm:puppeteer": gone("23.11.1", ["24.1.0"]) }, kept: true },
  { was: "minor", path: "packages/ui/package.json", line: 165, text: '{\n  "peerDependencies": {\n    "@types/dompurify": "^3.0.0"\n  }\n}', at: 3, premise: null, upstream: { "npm:@types/dompurify": gone("3.2.0") }, kept: true },
  { was: "minor", path: "ADR/009-supported-platforms.md", line: 28, text: "AWS Lambda uses Amazon Linux 2.", premise: made("Amazon Linux 2 is supported", { names: ["amazon linux"], version: "2" }), kept: true },

  // False
  { was: "false", path: "docs/adr/0260-support-requests.md", line: 94, text: "The format of the header is described in https://github.com/example/mailer.", premise: null, upstream: { "github:example/mailer": { ...archivedOnly, moved: true } }, kept: false },
  { was: "false", path: "doc/adr/0006-start-from-the-client.md", line: 53, text: "See the [style guide](https://github.com/example/api-style-guide) for the naming.", premise: null, upstream: { "github:example/api-style-guide": ended }, kept: false },
  { was: "false", path: "adr/webapp/28524-time-library.md", line: 10, text: "We move from https://github.com/example/elm-time, which has stopped, to elm/time.", premise: null, upstream: { "github:example/elm-time": ended }, kept: false },
  { was: "false", path: "docs/architecture/decisions/0008-secrets-storage.md", line: 43, text: "The fields are described in https://github.com/example/crd-spec.", premise: null, upstream: { "github:example/crd-spec": ended }, kept: false },
  { was: "false", path: "docs/architecture/decisions/0008-secrets-storage.md", line: 33, text: "We could use https://github.com/example/old-external-secrets, but it is deprecated.", premise: null, upstream: { "github:example/old-external-secrets": ended }, kept: false },
  { was: "false", path: "doc/adr/012-code-repositories.md", line: 48, text: "A list of tools is in https://github.com/example/phparch.", premise: null, upstream: { "github:example/phparch": ended }, kept: false },
  { was: "false", path: "docs/decisions/058-one-workspace.proposed.md", line: 29, text: "We use one workspace for https://github.com/owner/server.", premise: null, upstream: { "github:owner/server": ended }, kept: false },
  { was: "false", path: "docs/decisions/058-one-workspace.proposed.md", line: 30, text: "We use one workspace for https://github.com/owner/interface.", premise: null, upstream: { "github:owner/interface": ended }, kept: false },
  { was: "false", path: "docs/decisions/053-website-moves-in.proposed.md", line: 18, text: "The pipeline of https://github.com/owner/website runs here from now on.", premise: null, upstream: { "github:owner/website": ended }, kept: false },
  { was: "false", path: ".github/workflows/release-bump.yml", line: 112, text: "jobs:\n  release:\n    steps:\n      # uses: example/action-upterm@v1\n      # image: node:20", at: 4, premise: 60, kept: false },
  { was: "false", path: "policies/cli/Cargo.toml", line: 14, text: '[dependencies]\nariadne = "0.6.0"', at: 2, premise: null, upstream: { "cargo:ariadne": { archived: true, notice: "Moved to another host.", moved: true } }, kept: false },
  { was: "false", path: "sdk/js/Cargo.toml", line: 17, text: '[dependencies]\nconsole_error_panic_hook = "0.1.7"', at: 2, premise: null, upstream: { "cargo:console_error_panic_hook": archivedOnly }, kept: false },
  { was: "false", path: "relay/sources/daemon/Cargo.toml", line: 30, text: '[dependencies]\nlazy_static = "1"', at: 2, premise: null, upstream: { "cargo:lazy_static": archivedOnly }, kept: false },
  { was: "false", path: "package.json", line: 114, text: npm("@testing-library/jest-dom", "^6.6.3"), at: 3, premise: null, upstream: { "npm:@testing-library/jest-dom": gone("6.7.0", ["6.6.3", "6.9.1"]) }, kept: false },
  { was: "false", path: "packages/react/package.json", line: 45, text: npm("@testing-library/jest-dom", "^6.6.3"), at: 3, premise: null, upstream: { "npm:@testing-library/jest-dom": gone("6.7.0", ["6.6.3", "6.9.1"]) }, kept: false },
  { was: "false", path: "package.json", line: 17, text: '{\n  "engines": {\n    "node": ">=18"\n  }\n}', at: 3, premise: 47, kept: false },
  { was: "false", path: "packages/core/package.json", line: 25, text: '{\n  "engines": {\n    "node": ">=18"\n  }\n}', at: 3, premise: 47, kept: false },
  { was: "false", path: "format.gemspec", line: 20, text: 'spec.required_ruby_version = ">= 3.1"', premise: made("Ruby 3.1 gets security fixes", { names: ["ruby"], version: "3.1" }), kept: false },
  { was: "false", path: "apps/deployment/versions.tf", line: 26, text: 'required_version = ">= 1.5"', premise: made("Terraform 1.5 is supported", { names: ["terraform"], version: "1.5" }), kept: false },
  { was: "false", path: ".github/workflows/ci.yml", line: 24, text: "jobs:\n  test:\n    steps:\n      - uses: shivammathur/setup-php@v2\n        with:\n          php-version: '7.3'", at: 6, premise: made("Upstream PHP 7.3 gets security fixes", { names: ["upstream php"], version: "7.3" }), beside: { path: "docs/adr/0011-access-control.md", text: "The supported systems are Debian 10 and Debian 11." }, kept: false },
  { was: "false", path: ".github/workflows/ci.yml", line: 55, text: "jobs:\n  test:\n    steps:\n      - uses: shivammathur/setup-php@v2\n        with:\n          php-version: '8.2'", at: 6, premise: made("PHP 8.2 gets security fixes from the PHP project", { names: ["upstream php"], version: "8.2" }), beside: { path: "docs/adr/0011-access-control.md", text: "The supported systems are Debian 11 and Debian 12." }, kept: false },
  { was: "false", path: "doc/architecture/decisions/0145-tags-index.md", line: 62, text: "The cost was measured on MongoDB 4.2.8.", premise: made("MongoDB 4.2 is supported", { names: ["mongodb"], version: "4.2" }), kept: false },
  { was: "false", path: "doc/adr/0010-target-frameworks.md", line: 11, text: "The library previously targeted net5.0 and .NET 5.", premise: made(".NET 5 is supported", { names: [".net"], version: "5", ids: ["net5.0"] }), kept: false },
  { was: "false", path: "docs/decisions/002-search-engine.accepted.md", line: 32, text: "Pinned to OpenSearch 1.3.x.\n\n## Amendment\n\nThe cluster runs OpenSearch 3.5.", premise: made("OpenSearch 1.3 is supported", { names: ["opensearch"], version: "1.3" }), kept: false },
  { was: "false", path: "doc/adr/002-bucket-testing.md", line: 26, text: "The bundle we looked at had last been changed for PHP 7.", premise: made("PHP 7 is supported", { names: ["php"], version: "7" }), kept: false },
  { was: "false", path: "terraform/deployments/modules/templates/versions.tf", line: 2, text: 'terraform {\n  required_version = ">= 1.17.3"', at: 2, premise: 18, kept: false },
  { was: "false", path: "apps/deployment/versions.tf", line: 26, text: 'required_version = ">= 1.5"', premise: 18, kept: false },
  { was: "false", path: "compose.example.yml", line: 121, text: "services:\n  redis:\n    image: redis/redis-stack-server:7.4.0-v7", at: 3, premise: 31, kept: false },
  { was: "false", path: "docker-compose.yml", line: 36, text: "services:\n  redis:\n    image: redis:8.8.0", at: 3, premise: 31, kept: false },
];
