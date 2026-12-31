import { ACTOR_GITHUB, ACTOR_SYSTEM } from "../../lib/work/labels";

// Who changes work (work TDD, Shared modules; FRD FR-16, FR-70): a member, a
// rule (with the depth its change carries, FR-67), GitHub (webhook links) or
// Commons itself (the sweep: cycles, due dates, members who left). Rules,
// GitHub and Commons have no user, so their changes' notices carry no `by`
// and every tab announces them.
export type WorkActor =
  | { kind: "member"; userId: string; label: string }
  | { kind: "rule"; ruleId: string; label: string; depth: number }
  | { kind: "github" }
  | { kind: "system" };

export const GITHUB_ACTOR: WorkActor = { kind: "github" };
export const SYSTEM_ACTOR: WorkActor = { kind: "system" };

export function actorUserId(actor: WorkActor): string | null {
  return actor.kind === "member" ? actor.userId : null;
}

export function actorLabel(actor: WorkActor): string {
  switch (actor.kind) {
    case "member":
    case "rule":
      return actor.label;
    case "github": return ACTOR_GITHUB;
    case "system": return ACTOR_SYSTEM;
  }
}

export function actorRuleId(actor: WorkActor): string | null {
  return actor.kind === "rule" ? actor.ruleId : null;
}

// The depth a change's work events carry: a rule's change is one deeper
// than the event that ran it; everything else starts at 0.
export function actorDepth(actor: WorkActor): number {
  return actor.kind === "rule" ? actor.depth : 0;
}

// `by` for live notices: only members, so their own tabs skip announcing it.
export function actorBy(actor: WorkActor): { by?: string } {
  return actor.kind === "member" ? { by: actor.userId } : {};
}

// recordActivity's actor fields.
export function activityActor(actor: WorkActor): { actorUserId: string | null; actorLabel: string } {
  return { actorUserId: actorUserId(actor), actorLabel: actorLabel(actor) };
}
