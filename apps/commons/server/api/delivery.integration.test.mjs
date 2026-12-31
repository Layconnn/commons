import test from "node:test";

// Work: decision delivery (FR-17 to FR-28, FR-34) (work TDD, test plan), real database. Row 1 creates this file
// so the test:work-api step runs before row 4 fills it.
test.todo("follow-up candidates and idempotent creation; banner rules; Delivery counts; chips in one query; Delivered and its notification once, cleared on reopen; decided-no-plan health; move to replacement; convert action items; ticks both ways without loops; tasks from messages and comments with private sources");
