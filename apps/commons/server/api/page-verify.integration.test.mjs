import test from "node:test";

// Verified pages (knowledge TDD, test plan; FR-59 to FR-63), real database. Row 1 creates
// this file so the test:knowledge-api step runs before row 10 fills it.
test.todo("verified pages: permissions, badge data, edited-since counts, the Needs you window, one due notification per expiry across sweeps in the owner's zone, an owner leaving clears verification");
