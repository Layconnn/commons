import test from "node:test";

// Direct messages (real time TDD, test plan; FR-11 to FR-15), real database. Row 1 creates
// this file so the test:real-time-api step runs before row 4 fills it.
test.todo("direct messages: one conversation per pair and per set under concurrency, created with the first message only, message yourself, group size limits, leaving a group, hide and reappear");
