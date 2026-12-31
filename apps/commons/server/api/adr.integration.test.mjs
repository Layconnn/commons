import test from "node:test";

// Work: ADR export (FR-72 to FR-75) (work TDD, test plan), real database. Row 1 creates this file
// so the test:work-api step runs before row 10 fills it.
test.todo("download one; zip contents and index; filters; relative links; publish with the fake client (one commit under the folder, branch and pull request reuse), the permission message, one at a time");
