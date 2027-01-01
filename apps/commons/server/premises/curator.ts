import { prisma } from "../db/prisma";
import { env } from "../env";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";

// Who may publish a premise or change an answer (Public Premises FR-17; TDD,
// "Security and privacy"). Only the account ids in PREMISE_CURATORS, with
// two-step sign-in on. No workspace role, guest access, database field or
// request adds anyone, and being a curator opens no workspace.

// An account id as Prisma makes it. An email or a username is not one.
const ACCOUNT_ID = /^c[a-z0-9]{24}$/;
const NOBODY: ReadonlySet<string> = new Set();

// One entry that is not an account id makes the whole list untrusted: nobody.
export function parseCurators(value: string | undefined): ReadonlySet<string> {
  const ids = (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  if (!ids.length) return NOBODY;
  if (!ids.every((id) => ACCOUNT_ID.test(id))) {
    console.error("premises.curators.malformed: PREMISE_CURATORS must hold account ids separated by commas. Nobody is a curator.");
    return NOBODY;
  }
  return new Set(ids);
}

let parsed: { value: string | undefined; ids: ReadonlySet<string> } | undefined;
export function curatorIds(): ReadonlySet<string> {
  const value = env.PREMISE_CURATORS;
  if (!parsed || parsed.value !== value) parsed = { value, ids: parseCurators(value) };
  return parsed.ids;
}

export type CuratorState = "none" | "needs_two_step" | "curator";

// For pages and Home, which must not throw for everyone else.
export async function curatorState(userId: string): Promise<CuratorState> {
  if (!curatorIds().has(userId)) return "none";
  const user = await prisma.user.findFirst({ where: { id: userId, closedAt: null, erasedAt: null }, select: { totpEnabledAt: true } });
  if (!user) return "none";
  return user.totpEnabledAt ? "curator" : "needs_two_step";
}

export const CURATOR_TWO_STEP = "Turn on two-step sign-in to look after premises.";

// Everyone else gets the answer that a page that does not exist gives.
export async function requireCurator(userId: string): Promise<void> {
  const state = await curatorState(userId);
  if (state === "needs_two_step") throw new AppError("FORBIDDEN", CURATOR_TWO_STEP);
  if (state !== "curator") throw new AppError("NOT_FOUND", "Not found.");
}

// Each curator's open pages refetch (TDD, Live updates): a finding opened or
// settled, a draft published, a notice answered. Ids only.
export function emitCuratorChange({ findingId, by }: { findingId?: string; by?: string } = {}): void {
  for (const userId of curatorIds()) emitLive({ k: "premise.curator", u: userId, s: "p", ...(findingId ? { x: findingId } : {}), ...(by ? { by } : {}) });
}
