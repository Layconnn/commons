import test from "node:test";

// History (knowledge TDD, test plan; FR-39 to FR-43), real database. Row 1 creates
// this file so the test:knowledge-api step runs before row 7 fills it.
test.todo("history: automatic versions at 10 minutes and session end; named versions; diff by block id; restore keeps Before restore and reaches open copies; thinning keeps the right versions");
