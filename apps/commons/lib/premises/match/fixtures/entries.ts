// The first register of the TDD, as the matching needs it. Test data: the
// premises themselves are written in `apps/commons/premises` and checked there.
import type { Entry, Kind, Match } from "../text";

export type FixturePremise = Entry & { repository?: Record<string, string[]> };

function premise(number: number, statement: string, kind: Kind, match: Match, repository?: Record<string, string[]>, answer: Entry["answer"] = "NO_LONGER"): FixturePremise {
  return {
    number, statement, kind, answer, match, repository,
    since: answer === "NO_LONGER" ? "2026-01-01" : null,
    until: answer === "HOLDS" ? "2028-04-30" : null,
    notice: `${statement}: no longer true.`,
    instead: null,
    sourceUrl: "https://example.com/source",
    sourceName: "Example",
  };
}

const node = ["node", "node.js", "nodejs"];

export const FIXTURE_ENTRIES: FixturePremise[] = [
  premise(60, "Node 20 gets security fixes", "END_OF_SUPPORT", { names: node, version: "20" }, { docker: ["node"] }),
  premise(47, "Node 18 gets security fixes", "END_OF_SUPPORT", { names: node, version: "18" }, { docker: ["node"] }),
  premise(61, ".NET 8 is supported", "END_OF_SUPPORT", { names: [".net", "dotnet", ".net core"], version: "8", ids: ["net8.0"] }, { docker: ["dotnet/sdk", "dotnet/aspnet", "dotnet/runtime"] }),
  premise(62, "ESLint 9 is supported", "END_OF_SUPPORT", { names: ["eslint"], version: "9" }, { npm: ["eslint"] }),
  premise(63, "MongoDB 5.0 is supported", "END_OF_SUPPORT", { names: ["mongodb", "mongo"], version: "5.0" }, { docker: ["mongo"] }),
  premise(64, "MariaDB 10.6 has community support", "END_OF_SUPPORT", { names: ["mariadb"], version: "10.6" }, { docker: ["mariadb"] }),
  premise(65, "Debian 11 gets LTS security updates", "END_OF_SUPPORT", { names: ["debian"], version: "11", ids: ["bullseye"] }, { docker: ["debian"] }),
  premise(66, "rustls-pemfile is maintained", "RETIRED", { ids: ["rustls-pemfile"] }, { cargo: ["rustls-pemfile"] }),
  premise(67, "Earmark is maintained", "RETIRED", { names: ["earmark"], context: ["elixir", "hex", "markdown", "package", "library", "dependency", "mix"] }, { hex: ["earmark"] }),
  premise(68, "numo-tiny_linalg is developed", "RETIRED", { ids: ["numo-tiny_linalg"] }, { gem: ["numo-tiny_linalg"] }),
  premise(69, "serde_yaml is maintained", "RETIRED", { ids: ["serde_yaml", "serde-yaml"] }, { cargo: ["serde_yaml"] }),
  premise(70, "TSLint is maintained", "RETIRED", { ids: ["tslint"] }, { npm: ["tslint"] }),
  premise(55, "request is maintained", "RETIRED", { names: ["request"], context: ["npm", "package", "library", "dependency", "node module"] }, { npm: ["request"] }),
  premise(71, "Distroless still publishes Node 22 on Debian 12", "IMAGE", { ids: ["nodejs22-debian12"] }, { docker: ["distroless/nodejs22-debian12"] }),
  premise(72, "Redis Stack gets maintenance releases", "RETIRED", { names: ["redis stack"], ids: ["redis-stack", "redis-stack-server"] }, { docker: ["redis/redis-stack", "redis/redis-stack-server"] }),
  premise(9, "Heroku has a free tier", "RETIRED", { names: ["heroku"], claim: ["free tier", "free plan", "free dyno"] }),
  premise(31, "Redis is BSD licensed", "LICENSE", { names: ["redis"], claim: ["bsd", "open source"] }, { docker: ["redis"] }),
  premise(18, "Terraform is open source", "LICENSE", { names: ["terraform"], claim: ["open source", "mpl", "mozilla public license"] }),
  premise(73, "Elasticsearch has an open source license", "LICENSE", { names: ["elasticsearch"], claim: ["open source", "agpl", "agplv3"] }, undefined, "HOLDS"),
  premise(52, "Node 24 gets security fixes", "END_OF_SUPPORT", { names: node, version: "24" }, { docker: ["node"] }, "HOLDS"),
  premise(53, "Node 22 gets security fixes", "END_OF_SUPPORT", { names: node, version: "22" }, { docker: ["node"] }, "HOLDS"),
];
