"use client";

import { BellRing, Laptop, Smartphone } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import type { PushDevice } from "@repo/validators/push";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SettingsGroup, SettingsHeader, SettingsRow } from "@/components/settings/SettingsFrame";
import { Button } from "@/components/ui/Button";
import { currentSubscription, ensureRegistration, subscriptionKeys } from "@/lib/pwa/browser";
import { base64UrlToBytes, deviceLabel, minuteToTime, pushSupport, timeToMinute, type PushSupport } from "@/lib/pwa/device";
import { isStandalone } from "@/lib/pwa/install";
import { trpc } from "@/lib/trpc/api-client";

// Settings → Notifications → Devices and push (real time FRD, F14; FR-58 to
// FR-61). Turn push on for this browser, see and remove devices, send a test,
// and choose previews and quiet hours. Devices and options update live in the
// member's other tabs (push.changed).

export const PUSH_SETTINGS_COPY = {
  notSetUp: "Push isn't set up on this server yet.",
  unsupported: "This browser can't receive push.",
  iphone: "Add Commons to your Home Screen to get push on iPhone and iPad.",
  blocked: "Notifications are blocked for Commons in this browser. Allow them in the browser's site settings.",
  noDevices: "Push is off on all your devices.",
  on: "Push is on for this device.",
  off: "Push is off for this device.",
  notGranted: "Push needs permission to show notifications. Try again and choose Allow.",
  failed: "Could not turn on push. Try again.",
} as const;

const DEFAULT_QUIET = { start: 22 * 60, end: 7 * 60 };
const notice = "rounded-[10px] border-l-2 px-3 py-2 text-sm";
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

type Permission = NotificationPermission | "unknown";

// Which listed device this browser is, remembered here (the server never
// sends endpoints back).
type ThisDevice = { endpoint: string; id: string };
const THIS_DEVICE_KEY = "commons:push-device";

function readThisDevice(): ThisDevice | null {
  try {
    const value = JSON.parse(localStorage.getItem(THIS_DEVICE_KEY) ?? "null") as Partial<ThisDevice> | null;
    return value && typeof value.endpoint === "string" && typeof value.id === "string" ? { endpoint: value.endpoint, id: value.id } : null;
  } catch {
    return null;
  }
}

function writeThisDevice(value: ThisDevice | null) {
  try {
    if (value) localStorage.setItem(THIS_DEVICE_KEY, JSON.stringify(value));
    else localStorage.removeItem(THIS_DEVICE_KEY);
  } catch {
    // Without storage, "This device" shows until the page reloads.
  }
}

function readSupport(): PushSupport {
  return pushSupport({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    hasServiceWorker: "serviceWorker" in navigator,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    standalone: isStandalone(),
  });
}

type BrowserState = { support: PushSupport | null; permission: Permission; endpoint: string | null };

async function readBrowser(): Promise<BrowserState> {
  const support = readSupport();
  const permission: Permission = "Notification" in window ? Notification.permission : "unknown";
  const subscription = support === "supported" ? await currentSubscription() : null;
  return { support, permission, endpoint: subscription?.endpoint ?? null };
}

// This browser: whether it can get push, its permission and its subscription.
function useThisBrowser() {
  const [state, setState] = useState<BrowserState>({ support: null, permission: "unknown", endpoint: null });
  const refresh = useCallback(async () => setState(await readBrowser()), []);
  useEffect(() => {
    let current = true;
    void readBrowser().then((next) => {
      if (current) setState(next);
    });
    return () => {
      current = false;
    };
  }, []);
  return { ...state, refresh };
}

export function PushSettings() {
  const utils = trpc.useUtils();
  const config = trpc.push.config.useQuery(undefined, { staleTime: 5 * 60_000 });
  const devices = trpc.push.devices.useQuery();
  const browser = useThisBrowser();
  const mine = devices.data ?? [];
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Device data loads after hydration, so reading storage here can't mismatch.
  const [remembered, setRemembered] = useState<ThisDevice | null>(() => (typeof window === "undefined" ? null : readThisDevice()));

  const subscribe = trpc.push.subscribe.useMutation({ onSettled: () => void utils.push.devices.invalidate() });
  const unsubscribe = trpc.push.unsubscribe.useMutation({ onSettled: () => void utils.push.devices.invalidate() });

  // This browser is the listed device it subscribed as, while its
  // subscription exists and the server still lists it.
  const currentId = remembered && browser.endpoint === remembered.endpoint && mine.some((device) => device.id === remembered.id) ? remembered.id : null;

  const turnOn = async () => {
    const publicKey = config.data?.publicKey;
    if (!publicKey) return;
    setProblem(null);
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setProblem(permission === "denied" ? PUSH_SETTINGS_COPY.blocked : PUSH_SETTINGS_COPY.notGranted);
        return;
      }
      const registration = await ensureRegistration();
      const subscription = (await registration.pushManager.getSubscription())
        ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
      const keys = subscriptionKeys(subscription);
      if (!keys) throw new Error("No keys");
      const device = await subscribe.mutateAsync({ ...keys, deviceLabel: deviceLabel(navigator.userAgent) });
      const next = { endpoint: keys.endpoint, id: device.id };
      writeThisDevice(next);
      setRemembered(next);
    } catch (error) {
      // The server's words (the device limit, push not set up), or a general one.
      const fromServer = (error as { data?: unknown; message?: string }).data ? (error as Error).message : null;
      setProblem(fromServer ?? PUSH_SETTINGS_COPY.failed);
    } finally {
      setBusy(false);
      await browser.refresh();
    }
  };

  const turnOff = async () => {
    setProblem(null);
    setBusy(true);
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await unsubscribe.mutateAsync({ endpoint: subscription.endpoint }).catch(() => undefined);
        await subscription.unsubscribe().catch(() => false);
      }
      writeThisDevice(null);
      setRemembered(null);
    } finally {
      setBusy(false);
      await browser.refresh();
    }
  };

  const listedHere = Boolean(currentId);
  const enabled = config.data?.enabled ?? false;

  return <div className="min-w-0 max-w-[48rem]">
    <SettingsHeader title="Devices and push" intro="Push notifications on this and your other devices, for direct messages, mentions, reminders and the other kinds you choose." back={{ href: "/settings/notifications", label: "Notifications" }} />

    <SettingsGroup label="This device">
      <div className="px-5 py-4">
        {config.isLoading || browser.support === null ? <p className="text-sm text-text-muted">Checking this browser…</p>
          : !enabled ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.notSetUp}</p>
            : browser.support === "unsupported" ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.unsupported}</p>
              : browser.support === "ios-needs-install" ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.iphone}</p>
                : browser.permission === "denied" ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.blocked}</p>
                  : <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="flex items-center gap-2.5 text-[0.9375rem] text-text-primary">
                      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-callout text-brand-link"><BellRing size={17} /></span>
                      {listedHere ? PUSH_SETTINGS_COPY.on : PUSH_SETTINGS_COPY.off}
                    </p>
                    {listedHere
                      ? <Button onClick={() => void turnOff()} disabled={busy}>{busy ? "Turning off…" : "Turn off for this device"}</Button>
                      : <Button variant="primary" onClick={() => void turnOn()} disabled={busy}>{busy ? "Turning on…" : "Turn on push for this device"}</Button>}
                  </div>}
        {problem ? <p role="alert" className={`mt-3 ${notice} border-danger bg-surface-subtle text-danger`}>{problem}</p> : null}
      </div>
    </SettingsGroup>

    <DeviceList devices={devices} currentId={currentId} canTest={enabled} />
    <PushOptions />
  </div>;
}

type DevicesQuery = { data?: PushDevice[]; error: unknown; isFetching: boolean; refetch: () => unknown };

function DeviceList({ devices, currentId, canTest }: { devices: DevicesQuery; currentId: string | null; canTest: boolean }) {
  const utils = trpc.useUtils();
  const remove = trpc.push.remove.useMutation({ onSettled: () => void utils.push.devices.invalidate() });
  const test = trpc.push.test.useMutation({ onSettled: () => void utils.push.devices.invalidate() });
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const headingId = useId();

  const sendTest = (device: PushDevice) => {
    setResult(null);
    test.mutate({ deviceId: device.id }, {
      onSuccess: (sent) => setResult(sent.sent
        ? { ok: true, text: `Test push sent to ${device.deviceLabel}.` }
        : sent.removed ? { ok: false, text: `${device.deviceLabel} no longer accepts push, so it was removed.` } : { ok: false, text: `Could not reach ${device.deviceLabel}. Try again later.` }),
      onError: (error) => setResult({ ok: false, text: error.message }),
    });
  };

  return <section aria-labelledby={headingId} className="mt-7">
    <h2 id={headingId} className="type-canopy-label m-0 mb-2.5">Your devices</h2>
    <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
      {devices.data ? devices.data.length ? <ul aria-labelledby={headingId}>
        {devices.data.map((device) => {
          const phone = /iPhone|iPad|Android/.test(device.deviceLabel);
          const Icon = phone ? Smartphone : Laptop;
          return <li key={device.id} className="canopy-row flex flex-col gap-3 border-t border-border-subtle px-5 py-4 first:border-t-0 sm:flex-row sm:items-center">
            <span aria-hidden="true" className="hidden size-9 shrink-0 place-items-center rounded-[10px] bg-callout text-brand-link sm:grid"><Icon size={17} /></span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-medium text-text-primary">
                {device.deviceLabel}
                {device.id === currentId ? <span className="rounded-full bg-callout px-2 py-0.5 text-xs font-medium text-brand-link">This device</span> : null}
              </span>
              <span className="mt-0.5 block text-[0.8125rem] text-text-muted">
                Added {dateFormat.format(new Date(device.createdAt))} · {device.lastSuccessAt ? `Last used ${dateTimeFormat.format(new Date(device.lastSuccessAt))}` : "Not used yet"}
              </span>
            </span>
            <span className="flex shrink-0 gap-2">
              {canTest ? <Button size="sm" aria-label={`Send a test push to ${device.deviceLabel}`} disabled={test.isPending} onClick={() => sendTest(device)}>Send test</Button> : null}
              <Button size="sm" variant="ghost" aria-label={`Remove ${device.deviceLabel}`} disabled={remove.isPending && remove.variables?.deviceId === device.id} onClick={() => remove.mutate({ deviceId: device.id })}>Remove</Button>
            </span>
          </li>;
        })}
      </ul> : <p className="px-5 py-4 text-sm text-text-muted">{PUSH_SETTINGS_COPY.noDevices}</p>
        : devices.error ? <div className="p-4"><ErrorState title="Could not load your devices" description="Please try again in a moment." onRetry={() => void devices.refetch()} retrying={devices.isFetching} /></div>
          : <div className="p-4"><LoadingState label="Loading your devices…" /></div>}
    </div>
    {result ? <p role={result.ok ? "status" : "alert"} className={`mt-3 ${notice} ${result.ok ? "border-success bg-callout text-text-primary" : "border-danger bg-surface-subtle text-danger"}`}>{result.text}</p> : null}
    {remove.error ? <p role="alert" className={`mt-3 ${notice} border-danger bg-surface-subtle text-danger`}>{remove.error.message}</p> : null}
  </section>;
}

function SwitchRow({ label, description, checked, onChange, disabled }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return <label htmlFor={id} className="canopy-row flex cursor-pointer items-center gap-4 border-t border-border-subtle px-5 py-4 first:border-t-0 hover:bg-surface-subtle focus-within:bg-surface-subtle">
    <span className="min-w-0 flex-1">
      <span id={`${id}-label`} className="block text-[0.9375rem] font-medium text-text-primary">{label}</span>
      <span id={`${id}-description`} className="mt-0.5 block text-[0.8125rem] text-text-muted">{description}</span>
    </span>
    <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`} className="peer sr-only" />
    <span aria-hidden="true" className="relative h-6 w-10 shrink-0 rounded-full bg-control-border transition-colors peer-checked:bg-brand-action peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus-ring motion-reduce:transition-none after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-4" />
  </label>;
}

const timeField = "mt-1.5 min-h-10 w-full rounded-[10px] border border-control-border bg-surface px-3 text-sm text-text-primary !outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

// Previews and quiet hours (FR-60, FR-61).
export function PushOptions() {
  const utils = trpc.useUtils();
  const settings = trpc.push.settings.useQuery();
  const save = trpc.push.setSettings.useMutation({ onSuccess: (data) => utils.push.settings.setData(undefined, data) });
  const data = settings.data;
  const ids = { start: useId(), end: useId() };
  const savedStart = data?.quietStart ?? null;
  const savedEnd = data?.quietEnd ?? null;
  // An edit belongs to the saved times it started from: a save here or in
  // another tab (live) replaces it.
  const basis = `${savedStart}-${savedEnd}`;
  const [edit, setEdit] = useState<{ start: string; end: string; basis: string } | null>(null);
  const draft = edit && edit.basis === basis ? edit : null;
  const setDraft = (value: { start: string; end: string }) => setEdit({ ...value, basis });

  if (!data) return <div className="mt-7">{settings.error
    ? <ErrorState title="Could not load your push settings" description="Please try again in a moment." onRetry={() => void settings.refetch()} retrying={settings.isFetching} />
    : <LoadingState label="Loading your push settings…" />}</div>;

  const quietOn = savedStart !== null && savedEnd !== null;
  const shown = draft ?? { start: minuteToTime(savedStart ?? DEFAULT_QUIET.start), end: minuteToTime(savedEnd ?? DEFAULT_QUIET.end) };
  const start = timeToMinute(shown.start);
  const end = timeToMinute(shown.end);
  const invalid = start === null || end === null ? "Choose a start and an end time." : start === end ? "Choose different start and end times." : null;
  const zone = data.timeZone.replaceAll("_", " ");

  return <>
    <SettingsGroup label="Options">
      <SwitchRow label="Show message previews" description="Off shows “New message from Ada” instead of the message, for mentions and direct messages too." checked={data.pushPreviews}
        disabled={save.isPending} onChange={(on) => save.mutate({ pushPreviews: on })} />
      <SwitchRow label="Quiet hours" description={`No push between these times, in your time zone (${zone}). Notifications still reach your Inbox.`} checked={quietOn}
        disabled={save.isPending} onChange={(on) => save.mutate(on ? { quietStart: DEFAULT_QUIET.start, quietEnd: DEFAULT_QUIET.end } : { quietStart: null, quietEnd: null })} />
      {quietOn ? <form className="border-t border-border-subtle px-5 py-4" onSubmit={(event) => {
        event.preventDefault();
        if (invalid || start === null || end === null) return;
        save.mutate({ quietStart: start, quietEnd: end });
      }}>
        <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div>
            <label htmlFor={ids.start} className="text-sm font-medium text-text-primary">From</label>
            <input id={ids.start} type="time" value={shown.start} onChange={(event) => setDraft({ ...shown, start: event.target.value })} className={timeField} required />
          </div>
          <div>
            <label htmlFor={ids.end} className="text-sm font-medium text-text-primary">Until</label>
            <input id={ids.end} type="time" value={shown.end} onChange={(event) => setDraft({ ...shown, end: event.target.value })} className={timeField} required />
          </div>
          <Button type="submit" variant="primary" disabled={!draft || Boolean(invalid) || save.isPending}>{save.isPending ? "Saving…" : "Save quiet hours"}</Button>
        </div>
        {draft && invalid ? <p role="alert" className="mt-2 text-sm text-danger">{invalid}</p> : null}
        {(savedStart ?? 0) > (savedEnd ?? 0) && !draft ? <p className="mt-2 text-xs text-text-muted">Runs overnight, from {minuteToTime(savedStart!)} to {minuteToTime(savedEnd!)} the next morning.</p> : null}
      </form> : null}
      <SettingsRow label="Which notifications push" description="Push follows What notifies you: direct messages, mentions, reminders and more." href="/settings/notifications/kinds" />
    </SettingsGroup>
    {save.error ? <p role="alert" className={`mt-4 ${notice} border-danger bg-surface-subtle text-danger`}>Could not save. Try again.</p> : null}
  </>;
}
