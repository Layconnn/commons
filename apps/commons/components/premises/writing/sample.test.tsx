import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const sources = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
  const path = join(folder, item.name);
  if (item.isDirectory()) return item.name === "generated" ? [] : sources(path);
  return /\.tsx?$/.test(item.name) && !/\.test\.tsx?$/.test(item.name) ? [path] : [];
});

// Nobody may see a made-up notice: only tests use the sample premises.
it("no part of the app imports the sample premises", () => {
  const users = ["app", "components", "hooks", "lib", "server"].flatMap((folder) => sources(resolve(process.cwd(), folder)))
    .filter((path) => /SAMPLE_ENTRIES|writing\/sample["']/.test(readFileSync(path, "utf8")) && !/writing[\\/]sample\.ts$/.test(path));
  expect(users).toEqual([]);
}, 60_000);
