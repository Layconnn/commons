import assert from "node:assert/strict";
import test from "node:test";

import createJiti from "jiti";

const jiti = createJiti(import.meta.url);
const {
  WORKSPACE_ACTIONS,
  WORKSPACE_PERMISSIONS,
  canPerformWorkspaceAction,
  assertCanAssignRoleOnAddMember,
  assertCanDeleteDecision,
  assertCanEditDecision,
  assertExactlyOneOwner,
  assertCanSteward,
  canSteward,
  canRecordFollowThrough,
  canMarkQuestion,
  canAnswerQuestion,
  canReopenQuestion,
} = jiti("./workspace.permissions.ts");
const { AppError } = jiti("../errors/app-error.ts");

test("permission matrix grants expected actions by role", () => {
  assert.equal(canPerformWorkspaceAction("MEMBER", WORKSPACE_ACTIONS.CREATE_DISCUSSION), true);
  assert.equal(canPerformWorkspaceAction("MEMBER", WORKSPACE_ACTIONS.READ_DISCUSSION), true);
  assert.equal(canPerformWorkspaceAction("MEMBER", WORKSPACE_ACTIONS.MANAGE_DISCUSSION), false);
  assert.equal(canPerformWorkspaceAction("ADMIN", WORKSPACE_ACTIONS.ADD_MEMBER), true);
  assert.equal(canPerformWorkspaceAction("ADMIN", WORKSPACE_ACTIONS.MANAGE_DISCUSSION), true);
  assert.equal(canPerformWorkspaceAction("ADMIN", WORKSPACE_ACTIONS.TRANSFER_OWNERSHIP), false);
  assert.equal(canPerformWorkspaceAction("OWNER", WORKSPACE_ACTIONS.TRANSFER_OWNERSHIP), true);
  assert.equal(canPerformWorkspaceAction("MEMBER", WORKSPACE_ACTIONS.CREATE_DECISION), true);
  assert.equal(canPerformWorkspaceAction("MEMBER", WORKSPACE_ACTIONS.MANAGE_DECISION), false);
  assert.equal(canPerformWorkspaceAction("ADMIN", WORKSPACE_ACTIONS.MANAGE_DECISION), true);
  assert.equal(canPerformWorkspaceAction("OWNER", WORKSPACE_ACTIONS.MANAGE_DECISION), true);
});

const isForbidden = (error) => error instanceof AppError && error.code === "FORBIDDEN";

test("decision edits are limited to the author or a manager", () => {
  assert.doesNotThrow(() => assertCanEditDecision("MEMBER", true));
  assert.doesNotThrow(() => assertCanEditDecision("ADMIN", false));
  assert.throws(() => assertCanEditDecision("MEMBER", false), isForbidden);
});

test("authors delete their own proposals; managers delete any decision", () => {
  assert.doesNotThrow(() => assertCanDeleteDecision("MEMBER", true, "PROPOSED"));
  assert.throws(() => assertCanDeleteDecision("MEMBER", true, "DECIDED"), isForbidden);
  assert.throws(() => assertCanDeleteDecision("MEMBER", false, "PROPOSED"), isForbidden);
  for (const role of ["ADMIN", "OWNER"]) {
    for (const status of ["PROPOSED", "DECIDED", "SUPERSEDED"]) {
      assert.doesNotThrow(() => assertCanDeleteDecision(role, false, status));
    }
  }
});

test("admin cannot add owner role through addMember", () => {
  assert.throws(
    () => assertCanAssignRoleOnAddMember("ADMIN", "OWNER"),
    (error) =>
      error instanceof AppError &&
      error.code === "BAD_REQUEST" &&
      error.message.includes("transferOwnership"),
  );
});

test("exactly one owner invariant is enforced", () => {
  assert.doesNotThrow(() => assertExactlyOneOwner(["OWNER", "ADMIN", "MEMBER"]));

  assert.throws(
    () => assertExactlyOneOwner(["ADMIN", "MEMBER"]),
    (error) => error instanceof AppError && error.code === "INTERNAL",
  );

  assert.throws(
    () => assertExactlyOneOwner(["OWNER", "OWNER", "MEMBER"]),
    (error) => error instanceof AppError && error.code === "INTERNAL",
  );
});

// Signature depth (H2 FRD, Permissions; NFR-7).
test("stewards are the creator, the owner or a manager", () => {
  const decision = { createdById: "creator", ownerId: "owner" };
  assert.equal(canSteward("MEMBER", decision, "creator"), true);
  assert.equal(canSteward("MEMBER", decision, "owner"), true);
  assert.equal(canSteward("ADMIN", decision, "someone"), true);
  assert.equal(canSteward("MEMBER", decision, "someone"), false);
  assert.equal(canSteward("MEMBER", { createdById: null, ownerId: null }, "someone"), false);
  assert.throws(() => assertCanSteward("MEMBER", decision, "someone"), isForbidden);
});

test("only the owner or a manager records revisits and outcomes", () => {
  assert.equal(canRecordFollowThrough("MEMBER", { ownerId: "owner" }, "owner"), true);
  assert.equal(canRecordFollowThrough("OWNER", { ownerId: null }, "manager"), true);
  assert.equal(canRecordFollowThrough("MEMBER", { ownerId: "owner" }, "creator"), false);
});

test("questions: authors mark, askers and discussion authors answer, askers reopen", () => {
  assert.equal(canMarkQuestion("MEMBER", "me", "me"), true);
  assert.equal(canMarkQuestion("MEMBER", "other", "me"), false);
  assert.equal(canMarkQuestion("ADMIN", "other", "me"), true);
  const question = { askerId: "asker", discussionAuthorId: "author" };
  assert.equal(canAnswerQuestion("MEMBER", question, "asker"), true);
  assert.equal(canAnswerQuestion("MEMBER", question, "author"), true);
  assert.equal(canAnswerQuestion("MEMBER", question, "other"), false);
  assert.equal(canReopenQuestion("MEMBER", question, "author"), false);
  assert.equal(canReopenQuestion("MEMBER", question, "asker"), true);
  assert.equal(canReopenQuestion("ADMIN", question, "other"), true);
});

test("dissent notes change only by their author, managers included", () => {
  const { canChangeDissent } = jiti("./workspace.permissions.ts");
  assert.equal(canChangeDissent({ authorId: "me" }, "me"), true);
  assert.equal(canChangeDissent({ authorId: "other" }, "me"), false);
  // An erased author's note belongs to nobody.
  assert.equal(canChangeDissent({ authorId: null }, "me"), false);
});

test("saved views are seen and changed only by the member who saved them", () => {
  const { canChangeSavedView } = jiti("./workspace.permissions.ts");
  assert.equal(canChangeSavedView({ userId: "me" }, "me"), true);
  assert.equal(canChangeSavedView({ userId: "other" }, "me"), false);
});
