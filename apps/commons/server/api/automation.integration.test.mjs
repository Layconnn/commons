import test from "node:test";

// Work: automations (FR-61 to FR-70, NFR-10) (work TDD, test plan), real database. Row 1 creates this file
// so the test:work-api step runs before row 9 fills it.
test.todo("each trigger runs; conditions per trigger; each action; once per event under repeated processing; depth limit with two mutually triggering rules; hourly cap; auto-off after 5 failures; missing references fail with reasons; attribution; templates");
