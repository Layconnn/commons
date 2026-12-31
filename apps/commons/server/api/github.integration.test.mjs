import test from "node:test";

// Work: GitHub (FR-47 to FR-55, NFR-2, NFR-3, NFR-12) (work TDD, test plan), real database. Row 1 creates this file
// so the test:work-api step runs before row 7 fills it.
test.todo("not configured; connect with valid and forged state; signatures valid, invalid and missing; duplicate deliveries; the 5 MB cap; keys in title, branch and body; decision URLs; closing flags; state transitions; push and issues; uninstall; authors via OAuthAccount; no body text stored; webhook timing");
