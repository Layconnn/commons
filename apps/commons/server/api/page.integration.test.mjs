import test from "node:test";

// Pages (knowledge TDD, test plan; FR-1 to FR-12), real database. Row 1 creates
// this file so the test:knowledge-api step runs before row 2 fills it.
test.todo("pages: create with access inheritance; tree order and lazy children; move rules (cycle, depth, private) and concurrent moves; access and editors per level and role; owner hand-over; trash a subtree, restore to the old parent or the top level, purge by the sweep after 30 days; browser filters; saved; search returns only readable, not trashed, not templates; verified boost; seeded tree timing; mentions notify once and never for unreadable or private pages (row 3)");
