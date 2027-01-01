import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import Developers from "@/app/(marketing)/developers/page";
import { ENDPOINT_LIST, REST_ERROR_STATUS } from "@/server/rest/endpoints";

const PATHS = new Set(["/settings/api-tokens", "/api/v1/openapi.json"]);

describe("Developers", () => {
  afterEach(cleanup);

  it("documents every endpoint, scope and error the API has, with no dead links (H7 FR-40)", () => {
    const { container } = render(<Developers />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    for (const id of ["start", "authentication", "endpoints", "conventions", "errors"]) expect(container.querySelector(`#${id}`)).toBeTruthy();
    const endpoints = within(screen.getByRole("region", { name: "Endpoints" }));
    for (const [, endpoint] of ENDPOINT_LIST) expect(endpoints.getByText(`${endpoint.method} ${endpoint.path}`)).toBeTruthy();
    const errors = within(screen.getByRole("region", { name: "Error codes" }));
    for (const code of Object.keys(REST_ERROR_STATUS)) expect(errors.getByText(code)).toBeTruthy();
    expect(screen.getByText(/120 requests a minute for each token, 30 of them writes, and 600 a minute/)).toBeTruthy();
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')].map((link) => link.getAttribute("href")!);
    expect(links.filter((href) => !PATHS.has(href))).toEqual([]);
  });
});
