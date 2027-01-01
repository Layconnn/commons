import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AuthLayout } from "@/components/auth/AuthLayout";
import { LogoLink } from "./Logo";
import { LogoMark } from "./LogoMark";
import { DOUBLE_ARCH, SINGLE_ARCH } from "./paths";

const drawn = (container: HTMLElement) => container.querySelector("svg path")?.getAttribute("d");

describe("the logo (arch redesign FRD, FR-9, FR-10, FR-14)", () => {
  afterEach(cleanup);

  it("keeps the author's mark exactly", () => {
    expect(DOUBLE_ARCH).toBe("M0 0H32V22H28V15a5 5 0 0 0-10 0V22H14V15a5 5 0 0 0-10 0V22H0Z");
  });

  it("is one path in the text colour, hidden from screen readers", () => {
    const { container } = render(<LogoMark />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 32 22");
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelectorAll("*")).toHaveLength(1);
    expect(svg.querySelector("path")!.attributes).toHaveLength(1);
  });

  it("draws the double arch from 20 px wide and the single arch below", () => {
    expect(drawn(render(<LogoMark width={20} />).container)).toBe(DOUBLE_ARCH);
    expect(drawn(render(<LogoMark width={19} />).container)).toBe(SINGLE_ARCH);
  });

  it("names the link once, Commons home", () => {
    render(<LogoLink />);
    const link = screen.getByRole("link", { name: "Commons home" });
    expect(link.getAttribute("href")).toBe("/");
    expect(link.textContent).toBe("Commons home");
  });

  it("is on the sign-in pages, with no C left", () => {
    render(<AuthLayout variant="login" eyebrow="Hi" title="Sign in" description="Hello." footer={null}><p>Form</p></AuthLayout>);
    expect(drawn(screen.getByRole("link", { name: "Commons home" }))).toBe(DOUBLE_ARCH);
    expect(screen.queryByText("C", { exact: true })).toBeNull();
  });
});
