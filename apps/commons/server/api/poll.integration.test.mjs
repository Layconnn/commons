import test from "node:test";

// Polls (real time TDD, test plan; FR-35 to FR-40), real database. Row 1 creates
// this file so the test:real-time-api step runs before row 6 fills it.
test.todo("polls: option and length limits, single and multiple choice, changing a vote, closed polls refusing votes, anonymity, closing once, converting once, and discussion polls");
