import test from "node:test";

// Presence (real time TDD, test plan; FR-30 to FR-34), real database. Row 1 creates
// this file so the test:real-time-api step runs before row 5 fills it.
test.todo("presence: Redis states and expiry, statuses and do not disturb expiry, the typing throttle and audience, and @here reading active states");
