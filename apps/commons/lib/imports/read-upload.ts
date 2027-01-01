import { unzipSync } from "fflate";

import { IMPORT_MAX_BYTES } from "../enterprise/limits";
import { extensionOf, fileNameOf, isCsv, isMarkdown, normalizePath, plural } from "./paths";
import { ImportProblem, type Upload, type UploadFile } from "./types";

// Files or a zip into text files (H7 FRD, FR-49): read on the device. Zips
// inside the zip (Notion splits large exports) open in place. Nothing but
// Markdown and CSV is unpacked.

const MEGABYTE = 1024 * 1024;
export const TOO_LARGE = `An import takes up to ${IMPORT_MAX_BYTES / MEGABYTE} MB.`;
// Zips inside zips, this deep.
const ZIP_DEPTH = 3;

const isJunk = (path: string) => path.split("/").some((part) => part === "__MACOSX" || part.startsWith("."));
const isText = (path: string) => isMarkdown(path) || isCsv(path);

type Picked = Pick<File, "name" | "size" | "arrayBuffer">;

export async function readUpload(picked: readonly Picked[]): Promise<Upload> {
  const sources = picked.filter((file) => !isJunk(normalizePath(file.name)));
  if (!sources.length) throw new ImportProblem("Choose a file to import.");
  if (sources.reduce((sum, file) => sum + file.size, 0) > IMPORT_MAX_BYTES) throw new ImportProblem(`${sources.length === 1 ? "This file is" : "These files are"} too large. ${TOO_LARGE}`);

  const files: UploadFile[] = [];
  const others: string[] = [];
  const paths = new Set<string>();
  let unpacked = 0;
  const count = (bytes: number) => {
    unpacked += bytes;
    if (unpacked > IMPORT_MAX_BYTES) throw new ImportProblem(`There is too much text in this upload. ${TOO_LARGE}`);
  };
  const addFile = (path: string, bytes: Uint8Array) => {
    // Parts of a split export can repeat a file.
    if (paths.has(path)) return;
    paths.add(path);
    // Broken characters read as �; control characters never belong in text.
    files.push({ path, text: new TextDecoder().decode(bytes).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "") });
  };
  const openZip = (bytes: Uint8Array, depth: number) => {
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes, {
        filter: (entry) => {
          const path = normalizePath(entry.name);
          if (!path || entry.name.endsWith("/") || isJunk(path)) return false;
          if (isText(path) || extensionOf(path) === "zip") {
            count(entry.originalSize);
            return true;
          }
          others.push(path);
          return false;
        },
      });
    } catch (error) {
      if (error instanceof ImportProblem) throw error;
      throw new ImportProblem("This zip can't be opened. Export it again and try once more.");
    }
    for (const [name, content] of Object.entries(entries)) {
      const path = normalizePath(name);
      if (extensionOf(path) !== "zip") addFile(path, content);
      else if (depth < ZIP_DEPTH) openZip(content, depth + 1);
      else others.push(path);
    }
  };

  for (const file of sources) {
    const path = normalizePath(file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (extensionOf(path) === "zip") openZip(bytes, 1);
    else if (isText(path)) {
      count(bytes.byteLength);
      addFile(path, bytes);
    } else others.push(path);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { name: sources.length === 1 ? fileNameOf(normalizePath(sources[0]!.name)) : plural(sources.length, "file"), files, others };
}
