import test from "node:test";

// Work: task comments and history (FR-14 to FR-16) (work TDD, test plan), real database. Row 1 creates this file
// so the test:work-api step runs before row 3 fills it.
test.todo("comment lifecycle and permissions; TASK_COMMENT dedupe; history lines for every field, rule and GitHub actor");
