// Plain text from Markdown, for titles made from messages and comments
// (work FRD, FR-28): the words without syntax, on one line, cut to max
// characters at a word when one is near.
export function markdownToPlain(text: string, max: number): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/^\s*\[(?: |x|X)\]\s+/gm, "")
    .replace(/\*\*|__|~~|\*/g, "")
    // A single underscore is emphasis only around a phrase; inside a word or
    // a username (@maya_okafor) it stays.
    .replace(/(^|[\s(])_(?=\S)([^_]*?\S)_(?=$|[\s).,!?:;])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space >= max / 2 ? cut.slice(0, space) : cut).trimEnd();
}
