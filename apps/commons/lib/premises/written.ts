import { fieldsForType, templateValues } from "../decision-templates";

// A saved decision's text in the order of its form, under the names the
// matcher and the saved notices use (Public Premises TDD, "What is read").
// Which of them state the choice is the matcher's business.
export function decisionText(decision: Parameters<typeof templateValues>[0] & { question: string; outcome?: string | null }): { field: string; text: string }[] {
  const values = templateValues(decision);
  return [
    { field: "question", text: decision.question },
    { field: "outcome", text: decision.outcome ?? "" },
    ...fieldsForType(decision.type).map((item) => ({ field: item.key, text: values[item.key] ?? "" })),
  ].filter((item) => item.text);
}
