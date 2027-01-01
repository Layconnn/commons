import { AppError } from "../errors/app-error";

// Premises in a decision being written (Public Premises TDD, "On save").
// Row A13b fills this module and removes both functions below.

const NOT_YET = "This isn't available yet.";

export async function premisesNotBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", NOT_YET);
}

// The inputs already accept reasons and answers, and nothing saves them yet.
// Refusing is better than dropping what someone wrote. Empty lists pass.
export function refusePremiseFields(input: {
  reasons?: readonly unknown[];
  premiseAnswers?: readonly unknown[];
  assumptions?: readonly { premise?: number | null }[];
}): void {
  if (input.reasons?.length || input.premiseAnswers?.length || input.assumptions?.some((item) => item.premise != null)) {
    throw new AppError("SERVICE_UNAVAILABLE", NOT_YET);
  }
}
