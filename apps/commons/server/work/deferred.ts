// A work-event handler that cannot act yet (work TDD, Why is this here?): a
// pull request comment edited less than a minute ago (FR-59). Thrown from a
// handler, it leaves the event unprocessed and uncounted for a later run
// (the next request's processing or the work sweep), without reporting an
// error.
export class WorkEventDeferred extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkEventDeferred";
  }
}
