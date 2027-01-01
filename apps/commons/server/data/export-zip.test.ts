// @vitest-environment node
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { zipEntries, type ExportEntry } from "./export-zip";

async function zip(entries: AsyncIterable<ExportEntry>) {
  const chunks: Uint8Array[] = [];
  for await (const chunk of zipEntries(entries)) chunks.push(chunk);
  return unzipSync(new Uint8Array(Buffer.concat(chunks)));
}

describe("the export's zip (H7 FR-74)", () => {
  it("holds text written at once or in pieces, in any language, and empty files", async () => {
    async function* lines() { for (let line = 0; line < 2_000; line += 1) yield `line ${line}\n`; }
    async function* entries(): AsyncGenerator<ExportEntry> {
      yield { path: "README.md", body: "# Acme" };
      yield { path: "pages/Équipe/Ọ̀rọ̀.md", body: "Ẹ káàbọ̀" };
      yield { path: "tasks.csv", body: lines() };
      yield { path: "channels/quiet.jsonl", body: "" };
    }
    const files = await zip(entries());
    expect(Object.keys(files)).toEqual(["README.md", "pages/Équipe/Ọ̀rọ̀.md", "tasks.csv", "channels/quiet.jsonl"]);
    expect(strFromU8(files["pages/Équipe/Ọ̀rọ̀.md"]!)).toBe("Ẹ káàbọ̀");
    expect(strFromU8(files["tasks.csv"]!).split("\n")).toHaveLength(2_001);
    expect(files["channels/quiet.jsonl"]!).toHaveLength(0);
  });

  it("fails when a file cannot be read", async () => {
    async function* entries(): AsyncGenerator<ExportEntry> {
      yield { path: "README.md", body: "# Acme" };
      throw new Error("database gone");
    }
    await expect(zip(entries())).rejects.toThrow("database gone");
  });
});
