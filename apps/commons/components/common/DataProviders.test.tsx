import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { DataProviders } from "@/app/data-providers";
import { trpc } from "@/lib/trpc/api-client";
import { requireCsrfToken } from "@/server/middleware/csrf";

function ProviderProbe({ onClient }: { onClient: (client: QueryClient) => void }) {
  const client = useQueryClient();
  const utils = trpc.useUtils();
  useEffect(() => onClient(client));
  return <span>{utils.auth.me ? "Providers ready" : "Providers missing"}</span>;
}

describe("DataProviders", () => {
  afterEach(cleanup);

  it("supplies tRPC and retains one QueryClient across route-content rerenders", () => {
    const observedClients: QueryClient[] = [];
    const onClient = (client: QueryClient) => { observedClients.push(client); };
    const { rerender } = render(<DataProviders><ProviderProbe onClient={onClient} /></DataProviders>);
    expect(screen.getByText("Providers ready")).toBeTruthy();
    const firstClient = observedClients.at(-1);

    rerender(<DataProviders><div><ProviderProbe onClient={onClient} /></div></DataProviders>);
    expect(observedClients.at(-1)).toBe(firstClient);
  });
});

function SaveName() {
  const save = trpc.profile.update.useMutation();
  return <><button onClick={() => save.mutate({ name: "Ada" })}>Save</button><p>{save.isSuccess ? "Saved" : save.error?.message}</p></>;
}

// The server's own check, for a browser whose cookie holds "current".
describe("saving from any signed-in tab (#530)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      if (input === "/api/auth/csrf") return Response.json({ csrfToken: "current", userId: "u1" });
      const headers = new Headers(init?.headers);
      headers.set("cookie", "csrf_token=current");
      try {
        requireCsrfToken(headers, init?.method ?? "GET");
      } catch (error) {
        return Response.json([{ error: { json: { message: (error as Error).message, code: -32003, data: { code: "FORBIDDEN", csrfRefused: true } } } }], { status: 403 });
      }
      return Response.json([{ result: { data: { json: { name: "Ada" } } } }]);
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it.each([["has no token, opened by address", null], ["has an old token", "old"]])("saves in a tab that %s", async (_, token) => {
    if (token) sessionStorage.setItem("csrf_token", token);
    render(<DataProviders><SaveName /></DataProviders>);
    screen.getByRole("button", { name: "Save" }).click();
    expect(await screen.findByText("Saved")).toBeTruthy();
  });
});
