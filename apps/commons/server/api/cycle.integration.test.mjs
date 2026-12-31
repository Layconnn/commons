import test from "node:test";

// Work: cycles (FR-38 to FR-46) (work TDD, test plan), real database. Row 1 creates this file
// so the test:work-api step runs before row 6 fills it.
test.todo("turning on creates three cycles; the sweep completes, rolls over, starts, snapshots, catches up and is idempotent; settings rebuild upcoming cycles; report numbers with decision throughput and median lead time; frozen report; turning off");
