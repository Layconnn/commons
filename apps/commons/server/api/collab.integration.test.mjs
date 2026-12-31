import test from "node:test";

// Collaborative editing (knowledge TDD, test plan; FR-52 to FR-58), real database. Row 1 creates
// this file so the test:knowledge-api step runs before row 9 fills it.
test.todo("collaborative editing: awareness relay limits; access changed to read-only and revoked while open; polling fallback with the live driver off");
