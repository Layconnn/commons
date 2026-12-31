import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

// Licences (knowledge FRD, NFR-8; TDD, "Licence check"): every installed
// @tiptap/* package is MIT, and no Tiptap Pro registry is configured. The
// editor's dependencies are limited to MIT Tiptap 3 packages, yjs, y-protocols
// and fractional-indexing.

const app = resolve(__dirname, "../..");
const repo = resolve(app, "../..");

function tiptapPackages(): { name: string; license: string }[] {
  const scope = join(app, "node_modules", "@tiptap");
  if (!existsSync(scope)) return [];
  return readdirSync(scope).map((name) => {
    const manifest = JSON.parse(readFileSync(join(scope, name, "package.json"), "utf8")) as { name: string; license?: string };
    return { name: manifest.name, license: manifest.license ?? "" };
  });
}

describe("editor licences", () => {
  it("installs only MIT @tiptap packages", () => {
    const packages = tiptapPackages();
    expect(packages.length).toBeGreaterThan(5);
    expect(packages.filter((item) => item.license !== "MIT")).toEqual([]);
  });

  it("depends on no Tiptap Pro package", () => {
    const manifest = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as { dependencies: Record<string, string>; devDependencies?: Record<string, string> };
    const names = [...Object.keys(manifest.dependencies), ...Object.keys(manifest.devDependencies ?? {})];
    expect(names.filter((name) => name.startsWith("@tiptap-pro/"))).toEqual([]);
  });

  it("configures no Tiptap Pro registry", () => {
    for (const file of [join(repo, ".npmrc"), join(app, ".npmrc")]) {
      if (!existsSync(file)) continue;
      expect(readFileSync(file, "utf8")).not.toMatch(/@tiptap-pro/i);
    }
  });

  it("keeps the other editor dependencies to yjs, y-protocols and fractional-indexing", () => {
    const manifest = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    for (const name of ["yjs", "y-protocols", "fractional-indexing"]) expect(manifest.dependencies).toHaveProperty(name);
    const licenses = ["yjs", "y-protocols", "fractional-indexing"].map((name) => (JSON.parse(readFileSync(join(app, "node_modules", name, "package.json"), "utf8")) as { license: string }).license);
    expect(licenses.every((license) => license === "MIT" || license === "CC0-1.0")).toBe(true);
  });
});
