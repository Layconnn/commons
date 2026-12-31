import type { WorkEventRecord } from "../work/events";

// The rule engine (work FRD, FR-63 to FR-67; TDD, Automations): for each
// enabled rule with the event's trigger, in rule order, and each subject,
// one AutomationRun (unique per rule, event and subject), conditions checked
// against current state, then the actions through the same services members
// use, as "Commons automation · <rule>" with depth + 1. Events at MAX_DEPTH
// trigger nothing.
//
// Cross-row stub (row 1): row 9 replaces the body. Until then it does nothing.
export async function automationHandler(event: WorkEventRecord): Promise<void> {
  void event;
}
