import type { DecisionNoticeView } from "@repo/validators/premise";

import type { NoticeAnswer } from "./types";

// A saved notice's answer as the notice shows it. `by` is left out for the
// person looking: theirs reads "You".
export function savedAnswer(notice: Pick<DecisionNoticeView, "answer" | "note" | "answeredBy" | "answeredById">, viewerId?: string): NoticeAnswer | null {
  if (notice.answer === "NOT_ABOUT") return { answer: "NOT_ABOUT" };
  if (notice.answer !== "RELIED") return null;
  const own = Boolean(viewerId) && notice.answeredById === viewerId;
  return { answer: "RELIED", note: notice.note ?? "", ...(own ? {} : { by: notice.answeredBy ?? "Former member" }) };
}

// By premise number, for a form that edits a saved decision.
export function initialAnswers(notices: readonly DecisionNoticeView[] | undefined, viewerId?: string): Record<number, NoticeAnswer> {
  return Object.fromEntries((notices ?? []).flatMap((notice) => {
    const answer = savedAnswer(notice, viewerId);
    return answer ? [[notice.premise.number, answer]] : [];
  }));
}
