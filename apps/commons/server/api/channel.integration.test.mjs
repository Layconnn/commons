import test from "node:test";

// Channels (real time TDD, test plan; FR-1 to FR-10, FR-28, FR-29), real database. Row 1 creates
// this file so the test:real-time-api step runs before row 2 fills it.
test.todo("channels: names and uniqueness, the creation policy, join, add, remove, leave, archive rules, #general protections, system lines, events only for public channels, and message search returning only visible messages");
