import { strToU8, Zip, ZipDeflate } from "fflate";

// A zip written as its files are read (H7 TDD, Data retention and workspace
// export), so an export never sits in memory whole.

export type ExportEntry = { path: string; body: string | AsyncIterable<string> };

export async function* zipEntries(entries: AsyncIterable<ExportEntry>): AsyncGenerator<Uint8Array> {
  const ready: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else ready.push(chunk);
  });
  function* drain() {
    if (failure) throw failure;
    yield* ready.splice(0);
  }
  for await (const entry of entries) {
    const file = new ZipDeflate(entry.path, { level: 6 });
    zip.add(file);
    if (typeof entry.body === "string") file.push(strToU8(entry.body));
    else for await (const text of entry.body) {
      file.push(strToU8(text));
      yield* drain();
    }
    file.push(new Uint8Array(0), true);
    yield* drain();
  }
  zip.end();
  yield* drain();
}
