import test from "node:test";

// Decisions in pages (knowledge TDD, test plan; FR-27 to FR-33, FR-51), real database. Row 1 creates
// this file so the test:knowledge-api step runs before row 5 fills it.
test.todo("decisions in pages: backlinks follow edits and trash and respect readability; propose from a page writes the source, the event and the embed (also on Locked pages and when the block was deleted); decisions from a page listed once; a decision's Pages hide private sources");
