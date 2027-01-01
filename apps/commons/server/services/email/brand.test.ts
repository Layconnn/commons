// @vitest-environment node
import { describe, expect, it } from "vitest";

import { emailLogo, shortEmail } from "./brand";

describe("the mark in emails (arch redesign FRD, FR-9)", () => {
  const html = emailLogo("https://commons.example/");

  it("is the site's PNG at half its size, beside the word", () => {
    expect(html).toContain('src="https://commons.example/icons/email-mark.png"');
    expect(html).toContain('width="32" height="22"');
    expect(html).not.toContain("<svg");
  });

  it("says Commons once", () => {
    expect(html).toContain('alt=""');
    expect(html.match(/Commons/g)).toHaveLength(1);
  });

  it("opens a short message before its text", () => {
    const message = shortEmail("https://commons.example", "<p>Your code</p>");
    expect(message.indexOf("email-mark.png")).toBeLessThan(message.indexOf("<p>Your code</p>"));
  });
});
