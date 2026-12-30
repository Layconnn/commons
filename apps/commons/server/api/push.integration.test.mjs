import test from "node:test";

// Web push (real time TDD, test plan; FR-58 to FR-63), real database. Row 1 creates
// this file so the test:real-time-api step runs before row 9 fills it.
test.todo("web push: subscribe and the device limit, delivery to a local fake push endpoint, skipping when visible, in do not disturb or quiet hours, collapsing, 410 deleting the subscription, and previews off");
