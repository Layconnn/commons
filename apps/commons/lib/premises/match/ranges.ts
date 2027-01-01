// Version ranges, as far as the repository check needs them. Anything this does
// not understand is answered with "no", so that nothing is reported.

type Version = [number, number, number];

const PART = "(?:\\d{1,9}|[xX*])";
const ONE = new RegExp(`^(\\^|~>|~=|~|>=|<=|==|>|<|=)?\\s*v?(${PART})(?:\\.(${PART}))?(?:\\.(${PART}))?(?:\\.${PART})?(?:[-+_][\\w.+-]{0,80})?$`);

type Term = { operator: string; parts: number[]; pre: boolean };

function term(text: string): Term | null {
  const found = ONE.exec(text.trim());
  if (!found) return null;
  const parts: number[] = [];
  for (const part of found.slice(2, 5)) {
    if (part === undefined || !/^\d+$/.test(part)) break;
    parts.push(Number(part));
  }
  return { operator: found[1] ?? "", parts, pre: /\d-/.test(text) };
}

function alternatives(range: string): Term[][] | null {
  if (range.length > 200) return null;
  const all: Term[][] = [];
  for (const side of range.split("||")) {
    const plain = side.trim().replace(/(\^|~>|~=|~|>=|<=|==|>|<|=)\s+/g, "$1");
    if (!plain || / - /.test(plain)) return null;
    const terms = plain.split(/[\s,]+/).filter(Boolean).map(term);
    if (terms.some((one) => one === null)) return null;
    all.push(terms as Term[]);
  }
  return all;
}

/**
 * Does the range stay inside one version, such as "9" or "10.6"? An open lower
 * bound never does. In npm and Cargo, "^9.1" cannot leave 9.
 */
export function staysWithin(range: string | null, version: string, ecosystem: string): boolean {
  const all = range && alternatives(range);
  const target = version.split(".").map(Number);
  if (!all || target.some(Number.isNaN)) return false;
  return all.every((terms) => terms.length === 1 && fixedParts(terms[0], ecosystem).length >= target.length
    && target.every((part, i) => terms[0].parts[i] === part));
}

/** The leading parts of the version that cannot change. */
function fixedParts({ operator, parts }: Term, ecosystem: string): number[] {
  const caret = () => {
    const firstSet = parts.findIndex((part) => part > 0);
    return parts.slice(0, (firstSet === -1 ? parts.length - 1 : firstSet) + 1);
  };
  if (operator === "" && ecosystem === "cargo") return caret();
  if (operator === "" || operator === "=" || operator === "==") return parts;
  if (operator === "^") return caret();
  if (operator === "~") return parts.slice(0, Math.min(2, parts.length));
  // Ruby, Elixir and Python: the last part written may grow.
  if (operator === "~>" || operator === "~=") return parts.slice(0, Math.max(0, parts.length - 1));
  return [];
}

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Is this released version inside an npm range? Null when the range is not understood. */
export function satisfies(release: string, range: string): boolean | null {
  const all = alternatives(range);
  const found = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/.exec(release);
  if (!all) return null;
  // A release before the real one is installed only when it is named.
  if (!found) return all.some((terms) => terms.length === 1 && range.trim() === release);
  const version: Version = [Number(found[1]), Number(found[2]), Number(found[3])];
  return all.some((terms) => terms.every((one) => holds(version, one)));
}

function holds(version: Version, { operator, parts }: Term) {
  const low: Version = [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
  const next = (length: number): Version => {
    if (length <= 0) return [Infinity, 0, 0];
    const up: Version = [0, 0, 0];
    for (let i = 0; i < length; i++) up[i] = low[i];
    up[length - 1]++;
    return up;
  };
  const end = next(parts.length);
  switch (operator) {
    case ">=": return compare(version, low) >= 0;
    case ">": return parts.length < 3 ? compare(version, end) >= 0 : compare(version, low) > 0;
    case "<": return compare(version, low) < 0;
    case "<=": return parts.length < 3 ? compare(version, end) < 0 : compare(version, low) <= 0;
    default: {
      const fixed = operator === "" || operator === "=" || operator === "==" ? parts : fixedParts({ operator, parts, pre: false }, "npm");
      return compare(version, low) >= 0 && compare(version, next(fixed.length)) < 0;
    }
  }
}
