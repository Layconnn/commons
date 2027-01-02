import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseRowAction, renderUi as render } from "@/components/ui/rowMenu.testing";

// Installable app and push (real time FRD, F14; FR-56 to FR-62): the account
// menu item, the banner, Devices and push, and the app badge.
const mocks = vi.hoisted(() => ({
  config: { enabled: true, publicKey: "AQID" } as { enabled: boolean; publicKey: string | null },
  devices: [] as Array<{ id: string; deviceLabel: string; createdAt: Date; lastSuccessAt: Date | null }>,
  settings: { pushPreviews: true, quietStart: null as number | null, quietEnd: null as number | null, timeZone: "Africa/Lagos" },
  setSettings: vi.fn(),
  remove: vi.fn(),
  test: vi.fn(),
  badge: 0,
  invalidateBadge: vi.fn(),
  listener: null as null | ((notice: { k: string }) => void),
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({
      push: {
        devices: { invalidate: vi.fn() },
        settings: { setData: vi.fn() },
        badge: { invalidate: mocks.invalidateBadge },
      },
    }),
    push: {
      config: { useQuery: () => ({ data: mocks.config, isLoading: false }) },
      devices: { useQuery: () => ({ data: mocks.devices, error: null, isFetching: false, refetch: vi.fn() }) },
      settings: { useQuery: () => ({ data: mocks.settings, error: null, isFetching: false, refetch: vi.fn() }) },
      badge: { useQuery: () => ({ data: { count: mocks.badge } }) },
      subscribe: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      unsubscribe: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      remove: { useMutation: () => ({ mutate: mocks.remove, reset: vi.fn(), isPending: false, error: null, variables: undefined }) },
      test: { useMutation: () => ({ mutate: mocks.test, isPending: false }) },
      setSettings: { useMutation: () => ({ mutate: mocks.setSettings, isPending: false, error: null }) },
    },
  },
}));
vi.mock("@/components/live/LiveProvider", () => ({
  useLiveNotices: (listener: (notice: { k: string }) => void) => { mocks.listener = listener; },
}));

import { InstallBanner } from "./InstallBanner";
import { InstallItem } from "./InstallItem";
import { PUSH_SETTINGS_COPY, PushSettings } from "./PushSettings";
import { ServiceWorkerRegistrar } from "./ServiceWorkerRegistrar";
import { setInstallPromptForTests, type InstallPromptEvent } from "@/lib/pwa/install";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

function setUserAgent(value: string) {
  Object.defineProperty(window.navigator, "userAgent", { value, configurable: true });
}

function promptEvent(outcome: "accepted" | "dismissed" = "accepted") {
  const event = new Event("beforeinstallprompt") as InstallPromptEvent;
  Object.assign(event, { prompt: vi.fn(async () => undefined), userChoice: Promise.resolve({ outcome }) });
  return event;
}

beforeEach(() => {
  setUserAgent(CHROME);
  mocks.config = { enabled: true, publicKey: "AQID" };
  mocks.devices = [];
  mocks.settings = { pushPreviews: true, quietStart: null, quietEnd: null, timeZone: "Africa/Lagos" };
  mocks.badge = 0;
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  }
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  act(() => setInstallPromptForTests(null));
});

describe("InstallItem", () => {
  it("shows nothing where Commons can't be installed", () => {
    const { container } = render(<InstallItem />);
    expect(container.textContent).toBe("");
  });

  it("offers the browser's install prompt when there is one", async () => {
    const event = promptEvent();
    const onDone = vi.fn();
    render(<InstallItem onDone={onDone} />);
    act(() => setInstallPromptForTests(event));
    fireEvent.click(screen.getByRole("button", { name: "Install Commons" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(event.prompt).toHaveBeenCalledTimes(1);
  });

  it("explains Add to Home Screen on iPhone and iPad", async () => {
    setUserAgent(IPHONE);
    render(<InstallItem />);
    const button = await screen.findByRole("button", { name: "Install Commons" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Add to Home Screen/).closest("p")?.hidden).toBe(false);
  });
});

describe("InstallBanner", () => {
  it("shows once from the third visit, and stays away once dismissed", () => {
    localStorage.setItem("commons:visits", "2");
    render(<InstallBanner />);
    act(() => setInstallPromptForTests(promptEvent()));
    const banner = screen.getByRole("complementary", { name: "Install Commons" });
    fireEvent.click(within(banner).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("complementary", { name: "Install Commons" })).toBeNull();
    expect(localStorage.getItem("commons:install-banner")).toBe("dismissed");
    cleanup();
    sessionStorage.clear();
    render(<InstallBanner />);
    act(() => setInstallPromptForTests(promptEvent()));
    expect(screen.queryByRole("complementary", { name: "Install Commons" })).toBeNull();
  });

  it("waits for the third visit", () => {
    render(<InstallBanner />);
    act(() => setInstallPromptForTests(promptEvent()));
    expect(screen.queryByRole("complementary", { name: "Install Commons" })).toBeNull();
    expect(localStorage.getItem("commons:visits")).toBe("1");
  });
});

describe("PushSettings", () => {
  it("says when push isn't set up on this server", async () => {
    mocks.config = { enabled: false, publicKey: null };
    render(<PushSettings />);
    expect(await screen.findByText(PUSH_SETTINGS_COPY.notSetUp)).toBeTruthy();
    expect(screen.getByText(PUSH_SETTINGS_COPY.noDevices)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Devices and push" })).toBeTruthy();
  });

  it("says when this browser can't receive push", async () => {
    render(<PushSettings />);
    // jsdom has no PushManager.
    expect(await screen.findByText(PUSH_SETTINGS_COPY.unsupported)).toBeTruthy();
  });

  it("lists devices with a test and a remove for each", async () => {
    mocks.devices = [
      { id: "d1", deviceLabel: "Chrome on Windows", createdAt: new Date("2026-12-01T10:00:00Z"), lastSuccessAt: null },
      { id: "d2", deviceLabel: "Safari on iPhone", createdAt: new Date("2026-12-02T10:00:00Z"), lastSuccessAt: new Date("2026-12-30T09:00:00Z") },
    ];
    render(<PushSettings />);
    const [, first, second] = within(screen.getByRole("table", { name: "Your devices" })).getAllByRole("row");
    expect(first!.textContent).toContain("Not used yet");
    expect(second!.textContent).toContain("30 Dec");
    await chooseRowAction("Safari on iPhone", "Remove device");
    const remove = await screen.findByRole("dialog", { name: "Remove Safari on iPhone?" });
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(within(remove).getByRole("button", { name: "Remove device" }));
    expect(mocks.remove).toHaveBeenCalledWith({ deviceId: "d2" }, expect.anything());
    fireEvent.click(within(remove).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Send test: Chrome on Windows" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send a test push to Chrome on Windows?" })).getByRole("button", { name: "Send test" }));
    expect(mocks.test).toHaveBeenCalledWith({ deviceId: "d1" }, expect.anything());
  });

  it("turns previews off and quiet hours on", () => {
    render(<PushSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Show message previews" }));
    expect(mocks.setSettings).toHaveBeenCalledWith({ pushPreviews: false });
    const quiet = screen.getByRole("switch", { name: "Quiet hours" });
    expect(quiet.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText(/in your time zone \(Africa\/Lagos\)/)).toBeTruthy();
    fireEvent.click(quiet);
    expect(mocks.setSettings).toHaveBeenCalledWith({ quietStart: 1320, quietEnd: 420 });
  });

  it("edits quiet hours that cross midnight, refusing equal times", () => {
    mocks.settings = { ...mocks.settings, quietStart: 1320, quietEnd: 420 };
    render(<PushSettings />);
    expect(screen.getByText("Runs overnight, from 22:00 to 07:00 the next morning.")).toBeTruthy();
    const from = screen.getByLabelText("From");
    const until = screen.getByLabelText("Until");
    fireEvent.change(until, { target: { value: "22:00" } });
    expect(screen.getByRole("alert").textContent).toBe("Choose different start and end times.");
    expect((screen.getByRole("button", { name: "Save quiet hours" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(from, { target: { value: "23:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save quiet hours" }));
    expect(mocks.setSettings).toHaveBeenCalledWith({ quietStart: 1410, quietEnd: 1320 });
  });
});

describe("ServiceWorkerRegistrar", () => {
  it("keeps the app badge and refreshes it on reads and new notifications", () => {
    const setAppBadge = vi.fn(async () => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    Object.assign(window.navigator, { setAppBadge, clearAppBadge });
    mocks.badge = 3;
    const { rerender } = render(<ServiceWorkerRegistrar />);
    expect(setAppBadge).toHaveBeenCalledWith(3);
    mocks.listener?.({ k: "conversation.read" });
    mocks.listener?.({ k: "discussion.changed" });
    expect(mocks.invalidateBadge).toHaveBeenCalledTimes(1);
    mocks.badge = 0;
    rerender(<ServiceWorkerRegistrar />);
    expect(clearAppBadge).toHaveBeenCalled();
  });
});
