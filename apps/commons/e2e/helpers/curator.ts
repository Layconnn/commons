import type { Browser } from "@playwright/test";

import { db, signInAgain, type Member } from "./live";

// The curator of public premises in end-to-end tests. The server reads
// PREMISE_CURATORS once, when it starts, so the account has a fixed id
// (playwright.config.ts) and is made with it. A test-only id.
export const E2E_CURATOR_ID = `c${"e2ecurator".padEnd(24, "0")}`;

const username = "e2e_curator";

// A fresh curator without two-step sign-in, signed in on two devices. Turn it on
// with turnOnTwoStep afterwards: signing in then asks for a code.
export async function signInCurator(browser: Browser): Promise<[Member, Member]> {
  const prisma = await db();
  const { default: argon2 } = await import("argon2");
  await prisma.user.deleteMany({ where: { id: E2E_CURATOR_ID } });
  await prisma.user.create({ data: { id: E2E_CURATOR_ID, username, email: `${username}@example.test`, name: "Cleo", passwordHash: await argon2.hash(`password-${username}`, { type: argon2.argon2id }) } });
  const member = { id: E2E_CURATOR_ID, username, name: "Cleo" } as Member;
  return [await signInAgain(browser, member), await signInAgain(browser, member)];
}

export async function turnOnTwoStep() {
  await (await db()).user.update({ where: { id: E2E_CURATOR_ID }, data: { totpSecret: "sealed", totpEnabledAt: new Date() } });
}
