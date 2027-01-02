"use client";

import { BellRing, Laptop, Smartphone, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import type { PushDevice } from "@repo/validators/push";

import { ActionModal } from "@/components/common/ActionModal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SettingsGroup, SettingsHeader, SettingsRow } from "@/components/settings/SettingsFrame";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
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
const notice = "border-l-[3px] px-3 py-2 text-sm";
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

  return <div className="min-w-0">
    <SettingsHeader title="Devices and push" intro="Push notifications on this and your other devices, for direct messages, mentions, reminders and the other kinds you choose." back={{ href: "/settings/notifications", label: "Notifications" }} />

    <SettingsGroup label="This device">
      <div className="py-4">
        {config.isLoading || browser.support === null ? <p className="text-sm text-text-muted">Checking this browser…</p>
          : !enabled ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.notSetUp}</p>
            : browser.support === "unsupported" ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.unsupported}</p>
              : browser.support === "ios-needs-install" ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.iphone}</p>
                : browser.permission === "denied" ? <p role="status" className={`${notice} border-attention bg-surface-subtle text-text-primary`}>{PUSH_SETTINGS_COPY.blocked}</p>
                  : <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="flex items-center gap-2.5 text-sm text-text-primary">
                      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center text-text-secondary"><BellRing size={17} /></span>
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
  const [dialog, setDialog] = useState<{ kind: "test" | "remove"; id: string } | null>(null);
  const headingId = useId();
  const current = devices.data?.find((device) => device.id === dialog?.id);
  const close = () => setDialog(null);
  const open = (kind: "test" | "remove", id: string) => { setResult(null); remove.reset(); setDialog({ kind, id }); };

  const sendTest = (device: PushDevice) => {
    setResult(null);
    test.mutate({ deviceId: device.id }, {
      onSuccess: (sent) => setResult(sent.sent
        ? { ok: true, text: `Test push sent to ${device.deviceLabel}.` }
        : sent.removed ? { ok: false, text: `${device.deviceLabel} no longer accepts push, so it was removed.` } : { ok: false, text: `Could not reach ${device.deviceLabel}. Try again later.` }),
      onError: (error) => setResult({ ok: false, text: error.message }),
      onSettled: close,
    });
  };

  return <section aria-labelledby={headingId} className="mt-9">
    <h2 id={headingId} className="type-card-title m-0 mb-2.5">Your devices</h2>
    {devices.data ? devices.data.length ? <DataTable
      label="Your devices"
      rows={devices.data}
      rowKey={(device) => device.id}
      rowName={(device) => device.deviceLabel}
      columns={[
        { key: "device", header: "Device", cell: (device) => <span className="flex min-w-0 items-center gap-2">
          <RowTitle icon={/iPhone|iPad|Android/.test(device.deviceLabel) ? <Smartphone size={17} aria-hidden="true" /> : <Laptop size={17} aria-hidden="true" />}>{device.deviceLabel}</RowTitle>
          {device.id === currentId ? <StatusPill tone="decided" className="shrink-0 whitespace-nowrap">This device</StatusPill> : null}
        </span> },
        { key: "used", header: "Last used", width: "w-36", from: "sm", cell: (device) => device.lastSuccessAt ? dateTimeFormat.format(new Date(device.lastSuccessAt)) : "Not used yet" },
        { key: "added", header: "Added", width: "w-32", from: "lg", cell: (device) => dateFormat.format(new Date(device.createdAt)) },
      ]}
      details="button"
      button={(device) => canTest ? { key: "test", label: "Send test", icon: BellRing, onSelect: () => open("test", device.id) } : null}
      actions={(device) => [{ key: "remove", label: "Remove device", icon: Trash2, danger: true, onSelect: () => open("remove", device.id) }]}
    /> : <p className="border-y border-border py-4 text-sm text-text-muted">{PUSH_SETTINGS_COPY.noDevices}</p>
      : <div className="border-y border-border py-4">{devices.error
        ? <ErrorState title="Could not load your devices" description="Please try again in a moment." onRetry={() => void devices.refetch()} retrying={devices.isFetching} />
        : <LoadingState label="Loading your devices…" />}</div>}
    {current && dialog?.kind === "test" ? <ActionModal title={`Send a test push to ${current.deviceLabel}?`} description="It arrives like any other notification, so you can check that push works there." confirmLabel="Send test" busyLabel="Sending…"
      busy={test.isPending} onClose={close} onConfirm={() => sendTest(current)} /> : null}
    {current && dialog?.kind === "remove" ? <ActionModal title={`Remove ${current.deviceLabel}?`} description="It stops getting push at once. You can turn push on again from that device." confirmLabel="Remove device" busyLabel="Removing…" danger
      busy={remove.isPending} error={remove.error?.message} onClose={close} onConfirm={() => remove.mutate({ deviceId: current.id }, { onSuccess: close })} /> : null}
    {result ? <p role={result.ok ? "status" : "alert"} className={`mt-3 ${notice} ${result.ok ? "border-success bg-callout text-text-primary" : "border-danger bg-surface-subtle text-danger"}`}>{result.text}</p> : null}
  </section>;
}

function SwitchRow({ label, description, checked, onChange, disabled }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return <label htmlFor={id} className="canopy-row flex cursor-pointer items-center gap-4 py-4 hover:bg-surface-hover focus-within:bg-surface-hover">
    <span className="min-w-0 flex-1">
      <span id={`${id}-label`} className="block text-sm font-semibold text-text-primary">{label}</span>
      <span id={`${id}-description`} className="mt-0.5 block text-xs text-text-muted">{description}</span>
    </span>
    <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`} className="peer sr-only" />
    <span aria-hidden="true" className="relative h-6 w-10 shrink-0 rounded-full bg-control-border transition-colors peer-checked:bg-brand-action peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus-ring motion-reduce:transition-none after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-4" />
  </label>;
}

const timeField = "mt-1.5 min-h-10 w-full rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary focus-visible:ring-2 focus-visible:ring-focus-ring";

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
      {quietOn ? <form className="max-w-[40rem] py-4" onSubmit={(event) => {
        event.preventDefault();
        if (invalid || start === null || end === null) return;
        save.mutate({ quietStart: start, quietEnd: end });
      }}>
        <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div>
            <label htmlFor={ids.start} className="text-sm font-semibold text-text-primary">From</label>
            <input id={ids.start} type="time" value={shown.start} onChange={(event) => setDraft({ ...shown, start: event.target.value })} className={timeField} required />
          </div>
          <div>
            <label htmlFor={ids.end} className="text-sm font-semibold text-text-primary">Until</label>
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
