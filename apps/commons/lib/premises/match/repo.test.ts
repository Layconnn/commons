// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ALL_PREMISES, REPOSITORY_CASES, type RepositoryCase } from "./fixtures/repository-hits";
import { isManifest, readUses, readYaml } from "./manifests";
import { satisfies, staysWithin } from "./ranges";
import { chosenLinks, checkRepository, isClosedRecord, isRecord, type RepoPremise } from "./repo";

function run(found: RepositoryCase) {
  const premises: RepoPremise[] = found.premise === null ? []
    : typeof found.premise === "number" ? ALL_PREMISES.filter((premise) => premise.number === found.premise) : [found.premise];
  const text = "\n".repeat(found.line - (found.at ?? 1)) + found.text;
  return checkRepository({ owner: "owner", files: [{ path: found.path, text }, ...(found.beside ? [found.beside] : [])], premises, upstream: found.upstream });
}

describe("the 59 hits of the 20-repository test", () => {
  const of = (was: RepositoryCase["was"]) => REPOSITORY_CASES.filter((found) => found.was === was);

  it("has all of them", () => {
    expect([of("act").length, of("known").length, of("minor").length, of("false").length]).toEqual([6, 8, 16, 29]);
    expect(of("act").every((found) => found.kept)).toBe(true);
    expect(of("false").some((found) => found.kept)).toBe(false);
  });

  it.each(REPOSITORY_CASES.filter((found) => found.kept))("keeps ($was) $path:$line", (found) => {
    expect(run(found)).toEqual([expect.objectContaining({ path: found.path, line: found.line })]);
  });

  it.each(REPOSITORY_CASES.filter((found) => !found.kept))("drops ($was) $path:$line", (found) => {
    expect(run(found)).toEqual([]);
  });
});

describe("records", () => {
  it("are found by their folder", () => {
    for (const path of ["docs/adr/0001-a.md", "adr/web/1-a.md", "doc/architecture/decisions/0002-b.md", "ADR/009-c.md"]) expect(isRecord(path)).toBe(true);
    for (const path of ["docs/adr/README.md", "docs/guide.md", "docs/adr/a.png", "node_modules/x/adr/1.md"]) expect(isRecord(path)).toBe(false);
  });

  it("are skipped once replaced or turned down", () => {
    expect(isClosedRecord("adr/1.md", "# A\n\n## Status\n\nSuperseded by 4")).toBe(true);
    expect(isClosedRecord("adr/1.md", "---\nstatus: rejected\n---")).toBe(true);
    expect(isClosedRecord("adr/1.md", "* Status: **Deprecated**")).toBe(true);
    expect(isClosedRecord("adr/1-a.superseded.md", "")).toBe(true);
    expect(isClosedRecord("adr/1.md", "# A\n\nStatus: Accepted, supersedes 2")).toBe(false);
  });

  it("give only links that the record chooses, to other owners", () => {
    const text = "We use https://github.com/Some/Tool.\nSee https://github.com/some/other.\nWe use https://github.com/me/mine.\nWe do not use https://github.com/some/bad.";
    expect(chosenLinks(text, "Me")).toEqual([{ repository: "some/tool", start: 7 }]);
  });
});

describe("hits", () => {
  it("say what the evidence shows, never what was decided (FR-56)", () => {
    const hits = checkRepository({
      owner: "owner", premises: ALL_PREMISES,
      files: [
        { path: "package.json", text: '{"devDependencies":{"tslint":"^6.0.0"}}' },
        { path: "Dockerfile", text: "FROM node:20-bullseye AS build\nFROM build" },
        { path: "adr/1.md", text: "We use TSLint." },
        { path: ".github/workflows/ci.yml", text: "jobs:\n  t:\n    strategy:\n      matrix:\n        node: [18, 20, 24]" },
      ],
    });
    expect(hits.map((hit) => [hit.premise, hit.basis, hit.maybeOnPurpose, hit.also.length])).toEqual([
      [70, "mentions", false, 0], [70, "depends on", false, 0], [60, "names", false, 1], [65, "names", false, 0], [47, "names", true, 0],
    ]);
  });
});

describe("readers", () => {
  const names = (path: string, text: string) => readUses(path, text).map((found) => `${found.ecosystem}:${found.name}@${found.range ?? ""}`);

  it("read structure, not text", () => {
    expect(names("Dockerfile", "ARG V=20\n# FROM node:18\nFROM --platform=x node:${V}-alpine AS b\nFROM b\nCOPY --from=redis/redis-stack:7 /a /b")).toEqual(["docker:node@20-alpine", "docker:redis/redis-stack@7"]);
    expect(names(".github/workflows/a.yml", "jobs:\n  a:\n    container: node:20 # old\n    steps:\n      - run: |\n          image: node:18\n      - with: \n          node-version: ${{ matrix.node }}")).toEqual(["docker:node@20"]);
    expect(names("Cargo.toml", '[package]\nname = "x"\n[dependencies]\na = { version = "1", features = ["x"] }\n# b = "2"\n[dev-dependencies.c]\nversion = "3"')).toEqual(["cargo:a@1", "cargo:c@3"]);
    expect(names("pyproject.toml", '[project]\nrequires-python = ">=3.9"\ndependencies = ["a>=1", "b[x]==2"]\n[tool.poetry.dependencies]\nc = "^3"')).toEqual(["runtime:python@>=3.9", "pypi:a@>=1", "pypi:b@==2", "pypi:c@^3"]);
    expect(names("x.csproj", '<!-- <TargetFramework>net6.0</TargetFramework> -->\n<TargetFrameworks>net8.0;netstandard2.0</TargetFrameworks>\n<PackageReference Include="A" Version="1.0" />')).toEqual(["runtime:.net@8.0", "nuget:A@1.0"]);
    expect(names("Gemfile", 'ruby "3.2"\n# gem "x"\ngem "y", "~> 1.2"')).toEqual(["runtime:ruby@3.2", "gem:y@~> 1.2"]);
    expect(names("mix.exs", '  defp deps, do: [\n      {:earmark, "~> 1.4"},\n      # {:old, "1"}\n')).toEqual(["hex:earmark@~> 1.4"]);
    expect(names("package.json", '{"dependencies":{"a":"workspace:*","b":"npm:c@1","d":"1"},"description":"node 20"}')).toEqual(["npm:d@1"]);
    expect(names(".tool-versions", "nodejs 20.1.0")).toEqual(["runtime:node@20.1.0"]);
  });

  it("put up with broken files", () => {
    for (const path of ["package.json", "Cargo.toml", "a.csproj", "compose.yml", "pyproject.toml", "Dockerfile", "mix.exs", "composer.json", "global.json"]) {
      for (const text of ["", "{", "null", "[", "]".repeat(5_000), "- ".repeat(5_000), ": ".repeat(5_000), "<!--".repeat(5_000), "\u0000\uffff"]) expect(Array.isArray(readUses(path, text))).toBe(true);
    }
    expect(isManifest("node_modules/a/package.json")).toBe(false);
    expect(readYaml("a:\n- b: 1\n  c: [2, 3]\n- 4").map((found) => [found.keys.join("."), found.value])).toEqual([["a.b", "1"], ["a.c", "2"], ["a.c", "3"], ["a", "4"]]);
  });
});

describe("ranges", () => {
  it.each([
    ["20", "20", "runtime", true], ["20.x", "20", "runtime", true], ["v20.11.1", "20", "runtime", true], ["200", "20", "runtime", false],
    [">=20", "20", "runtime", false], ["^9.1.0", "9", "npm", true], ["~9.28.0", "9", "npm", true], ["^9 || ^10", "9", "npm", false], ["^9 || ~9.1", "9", "npm", true],
    ["^5.0.1", "5.0", "npm", false], ["~5.0.1", "5.0", "npm", true], ["2", "2", "cargo", true], ["2.1", "2.1", "cargo", false], ["~> 1.4", "1.4", "gem", false],
    ["~> 1.4.2", "1.4", "gem", true], ["lts/*", "20", "runtime", false], ["latest", "9", "npm", false], [">=9 <10", "9", "npm", false], ["*", "9", "npm", false], ["", "9", "npm", false],
  ] as const)("%s stays within %s (%s): %s", (range, version, ecosystem, expected) => expect(staysWithin(range, version, ecosystem)).toBe(expected));

  it.each([
    ["6.9.1", "^6.6.3", true], ["7.0.0", "^6.6.3", false], ["0.2.6", "^0.2.0", true], ["0.3.0", "^0.2.0", false], ["1.5.0", ">=1.2 <2", true], ["2.0.0", ">=1.2 <2", false],
    ["1.2.9", "~1.2.3", true], ["1.3.0", "~1.2.3", false], ["3.0.0", "*", true], ["3.0.0-beta.1", "^3.0.0", false], ["1.0.0", "nonsense!", null],
  ] as const)("%s in %s: %s", (release, range, expected) => expect(satisfies(release, range)).toBe(expected));
});
