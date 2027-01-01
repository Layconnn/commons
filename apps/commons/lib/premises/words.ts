// "30 April 2026". A premise's day is the same for every reader, so it is read as UTC.
export function premiseDayText(day: string | Date): string {
  const at = typeof day === "string" ? new Date(`${day.slice(0, 10)}T00:00:00Z`) : day;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(at);
}

// A file may give a month only: "December 2025".
export function premiseDayOrMonthText(day: string): string {
  return day.length === 7
    ? new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}-01T00:00:00Z`))
    : premiseDayText(day);
}

export const answerText = (answer: "HOLDS" | "NO_LONGER") => (answer === "HOLDS" ? "Still true" : "No longer true");
