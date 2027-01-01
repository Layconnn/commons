import { BRAND } from "../../../components/brand/paths";

// What every Commons email shares (arch redesign TDD, "The logo"). Email
// clients read no stylesheet, so the light theme's colours are written out.
export const EMAIL_COLORS = {
  paper: BRAND.paper,
  field: "#FFFFFF",
  ink: BRAND.forest,
  cream: BRAND.cream,
  muted: "#5A655E",
  accent: "#8F3026",
  line: "#BFC6BD",
} as const;

const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// The mark beside the word, in Georgia because mail clients don't load Besley.
// The picture is a PNG, since they drop SVG. Its alt is empty: the word beside
// it already says Commons, also when pictures are blocked.
export function emailLogo(baseUrl: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:10px;vertical-align:middle;"><img src="${escapeAttribute(`${baseUrl.replace(/\/+$/, "")}/icons/email-mark.png`)}" width="32" height="22" alt="" style="display:block;border:0;"></td>
<td style="vertical-align:middle;font:700 19px/1.2 Georgia,'Times New Roman',serif;color:${EMAIL_COLORS.ink};">Commons</td>
</tr></table>`;
}

// A short message, such as a code: the logo over its paragraphs, on a card.
export function shortEmail(baseUrl: string, body: string) {
  const { paper, field, ink, line } = EMAIL_COLORS;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>Commons</title></head>
<body style="margin:0;padding:0;background:${paper};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${paper};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${field};border:1px solid ${line};border-radius:2px;"><tr><td style="padding:28px;font:16px/1.55 Arial,Helvetica,sans-serif;color:${ink};">
${emailLogo(baseUrl)}
${body}
</td></tr></table>
</td></tr></table></body></html>`;
}
