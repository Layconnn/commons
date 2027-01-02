import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseRowAction, renderUi as render } from "@/components/ui/rowMenu.testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WebhookDeliveryView, WebhookEndpointView } from "@repo/validators/enterprise";

const mocks = vi.hoisted(() => {
  const action = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isSuccess: false, error: null as unknown });
  return {
    push: vi.fn(),
    list: [] as unknown[],
    endpoint: undefined as unknown,
    endpointError: null as unknown,
    deliveries: [] as unknown[],
    delivery: undefined as unknown,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    action,
    actions: {} as Record<"create" | "update" | "setEnabled" | "rotateSecret" | "remove" | "test" | "redeliver", ReturnType<typeof action>>,
  };
});

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/hooks/useWebhooks", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useWebhooks")>("@/hooks/useWebhooks");
  const query = (data: unknown, error: unknown = null) => ({ data, error, isLoading: false, isFetching: false, refetch: vi.fn() });
  return {
    webhookError: actual.webhookError,
    useWebhooks: () => query(mocks.list),
    useWebhook: () => query(mocks.endpoint, mocks.endpointError),
    useWebhookDeliveries: () => ({ ...query({ pages: [{ deliveries: mocks.deliveries, nextCursor: null }] }), hasNextPage: mocks.hasNextPage, isFetchingNextPage: false, fetchNextPage: mocks.fetchNextPage }),
    useWebhookDelivery: () => query(mocks.delivery),
    useWebhookActions: () => mocks.actions,
  };
});

import { WebhookDocs } from "@/components/marketing/WebhookDocs";
import { WEBHOOK_CATALOG } from "@/lib/enterprise/webhook-events";
import { deliveryResult } from "@/lib/enterprise/webhook-labels";

import { EndpointPage } from "./EndpointPage";
import { WebhooksPage } from "./WebhooksPage";

const endpoint = (overrides: Partial<WebhookEndpointView> = {}): WebhookEndpointView => ({
  id: "e1", workspaceId: "w1", url: "https://hooks.acme.test/commons?key=abc", description: null, events: [], status: "active", enabled: true, disabledReason: null,
  failingSince: null, consecutiveFailures: 0, previousSecretUntil: null, createdBy: { id: "u1", label: "Ada" }, createdAt: new Date("2027-01-02T10:00:00Z"), updatedAt: new Date("2027-01-02T10:00:00Z"), ...overrides,
});
const delivery = (overrides: Partial<WebhookDeliveryView> = {}): WebhookDeliveryView => ({
  id: "d1", eventId: "evt_1", eventType: "decision.finalized", status: "DELIVERED", attempts: 1, nextAttemptAt: null, lastStatusCode: 200, lastDurationMs: 84, lastError: null,
  createdAt: new Date("2027-01-02T10:00:00Z"), deliveredAt: new Date("2027-01-02T10:00:01Z"), ...overrides,
});

beforeEach(() => {
  Object.assign(mocks, { list: [], endpoint: endpoint(), endpointError: null, deliveries: [], delivery: undefined, hasNextPage: false });
  mocks.actions = { create: mocks.action(), update: mocks.action(), setEnabled: mocks.action(), rotateSecret: mocks.action(), remove: mocks.action(), test: mocks.action(), redeliver: mocks.action() };
  mocks.push.mockReset();
});
afterEach(() => cleanup());

describe("WebhooksPage (H7 FRD, F7.1, FR-41)", () => {
  it("explains webhooks when there are none", () => {
    render(<WebhooksPage workspaceId="w1" />);
    expect(screen.getByText("No endpoints yet. Webhooks tell your systems when something happens in Commons.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add endpoint" })).toBeTruthy();
  });

  it("lists endpoints with their state in words, and stops at ten", () => {
    mocks.list = [
      endpoint({ description: "Deploy bot", events: ["decision.finalized"] }),
      endpoint({ id: "e2", status: "failing", failingSince: new Date() }),
      endpoint({ id: "e3", status: "off", enabled: false, disabledReason: "failing" }),
      ...Array.from({ length: 7 }, (_, index) => endpoint({ id: `x${index}` })),
    ];
    render(<WebhooksPage workspaceId="w1" />);
    expect(screen.getByRole("link", { name: "Deploy bot" }).getAttribute("href")).toBe("/workspace/w1/settings/webhooks/e1");
    expect(screen.getByText(/Failing since/)).toBeTruthy();
    expect(screen.getByText("Turned off after repeated failures")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add endpoint" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does everything to an endpoint from its row, each in its own dialog", async () => {
    mocks.list = [endpoint({ description: "Deploy bot" }), endpoint({ id: "e2", description: "Old bot", status: "off", enabled: false })];
    mocks.actions.rotateSecret.mutate.mockImplementation((_input, options) => options.onSuccess({ endpoint: endpoint(), secret: "whsec_new" }));
    mocks.actions.test.mutate.mockImplementation((_input, options) => options.onSuccess());
    render(<WebhooksPage workspaceId="w1" />);
    await chooseRowAction("Deploy bot", "Send test event");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Send a test event?" })).getByRole("button", { name: "Send test event" }));
    expect(mocks.actions.test.mutate).toHaveBeenCalledWith({ endpointId: "e1" }, expect.any(Object));
    expect(screen.getByRole("status").textContent).toContain("Test event sent.");
    await chooseRowAction("Deploy bot", "Rotate secret");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Rotate the signing secret?" })).getByRole("button", { name: "Rotate secret" }));
    expect(screen.getByDisplayValue("whsec_new")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByDisplayValue("whsec_new")).toBeNull();
    await chooseRowAction("Old bot", "Turn on");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Turn on this endpoint?" })).getByRole("button", { name: "Turn on" }));
    expect(mocks.actions.setEnabled.mutate).toHaveBeenCalledWith({ endpointId: "e2", enabled: true }, expect.any(Object));
  }, 20_000);

  it("adds an endpoint for chosen events and shows its secret once", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    mocks.actions.create.mutate.mockImplementation((_input, options) => options.onSuccess({ endpoint: endpoint(), secret: "whsec_shown-once" }));
    render(<WebhooksPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Add endpoint" }));
    const dialog = within(screen.getByRole("dialog", { name: "Add an endpoint" }));
    fireEvent.click(dialog.getByRole("button", { name: "Add endpoint" }));
    expect(dialog.getByRole("alert").textContent).toContain("starting with https://");

    fireEvent.change(dialog.getByRole("textbox", { name: "Address" }), { target: { value: " https://hooks.acme.test/commons " } });
    fireEvent.click(dialog.getByRole("radio", { name: "Choose events" }));
    fireEvent.click(dialog.getByRole("button", { name: "Add endpoint" }));
    expect(dialog.getByRole("alert").textContent).toContain("Choose at least one event");
    fireEvent.click(dialog.getByRole("checkbox", { name: /^decision\.finalized/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Add endpoint" }));
    expect(mocks.actions.create.mutate).toHaveBeenCalledWith({ workspaceId: "w1", url: "https://hooks.acme.test/commons", description: undefined, events: ["decision.finalized"] }, expect.any(Object));

    const shown = within(screen.getByRole("dialog", { name: "Endpoint added" }));
    expect((shown.getByRole("textbox", { name: "Signing secret" }) as HTMLInputElement).value).toBe("whsec_shown-once");
    expect(shown.getByText(/You won.t see this again/)).toBeTruthy();
    fireEvent.click(shown.getByRole("button", { name: "Copy signing secret" }));
    await waitFor(() => expect(shown.getByRole("status").textContent).toBe("Signing secret copied."));
    expect(writeText).toHaveBeenCalledWith("whsec_shown-once");
    fireEvent.click(shown.getByRole("button", { name: "Done" }));
    expect(screen.queryByDisplayValue("whsec_shown-once")).toBeNull();
    // The full checklist makes role lookups slow on a busy machine.
  }, 20_000);

  it("says why the server refused an address", () => {
    mocks.actions.create.error = { data: { code: "BAD_REQUEST" }, message: "This address can't receive webhooks." };
    render(<WebhooksPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Add endpoint" }));
    expect(screen.getByRole("alert").textContent).toBe("This address can't receive webhooks.");
    expect(screen.getByRole("textbox", { name: "Address" }).getAttribute("aria-invalid")).toBe("true");
  });
});

describe("EndpointPage (H7 FRD, F7.2 to F7.4, FR-47, FR-48)", () => {
  it("sends a test event, and logs deliveries with their answers", () => {
    mocks.deliveries = [delivery({ id: "d2", status: "PENDING", attempts: 2, nextAttemptAt: new Date(), lastStatusCode: 500, lastError: "http" }), delivery()];
    mocks.hasNextPage = true;
    render(<EndpointPage workspaceId="w1" endpointId="e1" />);
    fireEvent.click(screen.getByRole("button", { name: "Send test event" }));
    expect(mocks.actions.test.mutate).toHaveBeenCalledWith({ endpointId: "e1" });
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows[1]!.textContent).toContain("Retrying");
    expect(rows[1]!.textContent).toContain("HTTP 500");
    expect(rows[2]!.textContent).toContain("Delivered");
    fireEvent.click(screen.getByRole("button", { name: "Show older deliveries" }));
    expect(mocks.fetchNextPage).toHaveBeenCalled();
  });

  it("opens a delivery, shows the answer as text, and redelivers", async () => {
    mocks.deliveries = [delivery()];
    mocks.delivery = delivery({ request: { headers: { "Commons-Event": "decision.finalized" }, body: '{"id":"evt_1"}' }, response: { status: 200, headers: { server: "x" }, body: "<img src=x onerror=alert(1)>" } });
    render(<EndpointPage workspaceId="w1" endpointId="e1" />);
    fireEvent.click(screen.getByRole("button", { name: "View details: decision.finalized" }));
    const dialog = screen.getByRole("dialog", { name: "decision.finalized" });
    expect(within(dialog).getByRole("region", { name: "Response body" }).textContent).toBe("<img src=x onerror=alert(1)>");
    expect(dialog.querySelector("img")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Redeliver" }));
    expect(mocks.actions.redeliver.mutate).toHaveBeenCalledWith({ deliveryId: "d1" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await chooseRowAction("decision.finalized", "Redeliver");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Send decision.finalized again?" })).getByRole("button", { name: "Redeliver" }));
    expect(mocks.actions.redeliver.mutate).toHaveBeenLastCalledWith({ deliveryId: "d1" }, expect.any(Object));
  });

  it("asks before turning off, rotating and deleting", () => {
    mocks.actions.rotateSecret.mutate.mockImplementation((_input, options) => options.onSuccess({ endpoint: endpoint(), secret: "whsec_new" }));
    mocks.actions.remove.mutate.mockImplementation((_input, options) => options.onSuccess());
    render(<EndpointPage workspaceId="w1" endpointId="e1" />);
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(mocks.actions.setEnabled.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off" }));
    expect(mocks.actions.setEnabled.mutate).toHaveBeenCalledWith({ endpointId: "e1", enabled: false }, expect.any(Object));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Rotate secret" }));
    expect(screen.getByDisplayValue("whsec_new")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete endpoint" }));
    expect(mocks.push).toHaveBeenCalledWith("/workspace/w1/settings/webhooks");
  });

  it("explains an endpoint Commons turned off, and turns it on again", () => {
    mocks.endpoint = endpoint({ status: "off", enabled: false, disabledReason: "failing" });
    render(<EndpointPage workspaceId="w1" endpointId="e1" />);
    expect(screen.getByText(/Turned off after repeated failures/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send test event" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(mocks.actions.setEnabled.mutate).toHaveBeenCalledWith({ endpointId: "e1", enabled: true });
  });

  it("says so when it was deleted in another tab", () => {
    mocks.endpointError = { data: { code: "NOT_FOUND" }, message: "Endpoint not found." };
    render(<EndpointPage workspaceId="w1" endpointId="e1" />);
    expect(screen.getByText("This endpoint was deleted.")).toBeTruthy();
    expect(screen.queryByText(/hooks\.acme\.test/)).toBeNull();
  });
});

describe("words", () => {
  it("names every reason a delivery failed", () => {
    const failed = (lastError: string, lastStatusCode: number | null = null) => deliveryResult({ status: "FAILED", attempts: 6, lastError, lastStatusCode });
    expect(failed("http", 500)).toBe("HTTP 500");
    expect(failed("redirect", 302)).toBe("HTTP 302 · Redirected; redirects aren't followed");
    expect(failed("timeout")).toBe("No answer within 10 seconds");
    expect(failed("refused_address")).toBe("This address can't receive webhooks");
  });

  it("documents every event type and the signature check", () => {
    render(<WebhookDocs />);
    for (const entry of WEBHOOK_CATALOG) expect(screen.getAllByText(entry.type).length).toBeGreaterThan(0);
    expect(screen.getByRole("region", { name: "Checking a signature in Node" }).textContent).toContain("timingSafeEqual");
  });
});
