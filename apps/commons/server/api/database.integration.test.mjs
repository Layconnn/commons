import test from "node:test";

// Databases (knowledge TDD, test plan; FR-44 to FR-51, NFR-3), real database. Row 1 creates
// this file so the test:knowledge-api step runs before row 8 fills it.
test.todo("databases: property limits and conversions with counts; value validation per type; concurrent setCell on different cells keeps both; filters and sorts per operator; board grouping and moves; views; 1,000-row timing");
