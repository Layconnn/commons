// The name of the register, in one place (Public Premises PRD, "Decisions taken").
export const PREMISES_NAME = "Public Premises";

// The open data license of the premise files and of everything served from them.
// The text beside the files is `premises/LICENSE.md`.
export const PREMISES_LICENSE = {
  id: "CC-BY-4.0",
  name: "Creative Commons Attribution 4.0 International",
  url: "https://creativecommons.org/licenses/by/4.0/",
  attribution: "Public Premises by Commons, CC BY 4.0",
} as const;

/** 31 is written P-0031. Numbers over 9999 keep all their digits. */
export function premiseNumber(number: number): string {
  return `P-${String(number).padStart(4, "0")}`;
}

/** Any spelling of a number in an address: P-0031, p-31, 31. Anything else is null. */
export function readPremiseNumber(text: string): number | null {
  const digits = /^(?:p-?)?0*([1-9]\d{0,5})$/i.exec(text)?.[1];
  return digits ? Number(digits) : null;
}

export const premisePath = (number: number) => `/premises/${premiseNumber(number)}`;
