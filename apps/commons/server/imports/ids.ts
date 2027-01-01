import { createHash } from "node:crypto";

// The id an import gives the item made from a source path (H7 TDD, Imports).
// It depends only on the import and the path, so a page can link to one that
// a later batch creates, and a batch sent twice can never make a second copy.
// The same shape as cuid(): "c" and 24 letters or digits.
export function importedId(jobId: string, sourceKey: string): string {
  const digest = createHash("sha256").update(`${jobId}\n${sourceKey}`).digest("hex");
  return `c${BigInt(`0x${digest}`).toString(36).padStart(50, "0").slice(-24)}`;
}
