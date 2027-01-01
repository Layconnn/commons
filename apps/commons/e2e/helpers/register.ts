import type { Browser, Page } from "@playwright/test";

import { signInCurator, turnOnTwoStep } from "./curator";
import { db } from "./live";

// The public register in end-to-end tests. Its pages are kept in Next.js's
// cache until a curator's action expires them, so rows written straight to the
// database show only after one.

// The real premise files, as an import leaves them: some published, the rest drafts.
export async function seedRegister({ published = [], drafts = [] }: { published?: number[]; drafts?: number[] }) {
  const prisma = await db();
  const { createJiti } = await import("jiti");
  const jiti = createJiti(__filename);
  const { fromFile } = await jiti.import<typeof import("../../server/premises/content")>("../../server/premises/content.ts");
  const { premiseFileSchema } = await jiti.import<typeof import("../../lib/premises/schema")>("../../lib/premises/schema.ts");
  const { premiseFiles } = await jiti.import<typeof import("../../premises")>("../../premises/index.ts");
  const wanted = new Set([...published, ...drafts]);
  for (const file of premiseFiles.map((content) => premiseFileSchema.parse(content)).filter((entry) => wanted.has(entry.number))) {
    await prisma.premise.create({ data: { ...fromFile(file), checkTarget: undefined, ...(published.includes(file.number) ? { status: "PUBLISHED" as const, publishedAt: new Date() } : {}) } });
  }
}

// A curator's action that changes nothing a visitor sees.
export async function expireRegister(curator: Page) {
  const prisma = await db();
  const number = 999_999;
  await prisma.premise.create({ data: { number, statement: "Only for the cache", answer: "NO_LONGER", status: "PUBLISHED", publishedAt: new Date(), content: {}, contentHash: "cache", sourceUrl: "https://example.com/" } });
  const status = await curator.evaluate(async (input) => (await fetch("/api/trpc/premiseCurator.setMatching", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": sessionStorage.getItem("csrf_token") ?? "" }, body: JSON.stringify({ json: input }) })).status, { number, on: false });
  await prisma.premise.delete({ where: { number } });
  if (status !== 200) throw new Error(`The register was not expired: ${status}`);
}

// Leaves the next test, and the next file, a site with nothing published.
export async function emptyRegister(browser: Browser) {
  const prisma = await db();
  // A premise that a decision rests on cannot be deleted.
  await prisma.decisionAssumption.deleteMany({ where: { premiseId: { not: null } } });
  await prisma.decisionPremiseNotice.deleteMany({});
  await prisma.premise.deleteMany({});
  const [curator, other] = await signInCurator(browser);
  await turnOnTwoStep();
  await expireRegister(curator.page);
  await curator.context.close();
  await other.context.close();
}
