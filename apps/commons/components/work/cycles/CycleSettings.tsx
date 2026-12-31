"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { CYCLE_START_DAYS, CYCLE_WEEKS, type CycleSettings as CycleSettingsData } from "@repo/validators/cycle";
import { Modal } from "@/components/common/Modal";
import { ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";

import { lengthLabel, WEEKDAY_LABELS } from "./cycleFormat";
import { cycleError, useCycleSettings, useUpdateCycleSettings } from "./useCycles";

// Cycles in workspace settings (work FRD, F10.1, FR-38, FR-46): length,
// start day, time zone and roll-over. Managers turn cycles on (Commons
// creates the current cycle and the next two), change them (from the next
// cycle not yet started) or turn them off (upcoming cycles go, the current
// one completes now). Everyone else sees the settings read-only. Live:
// cycle.changed refreshes cycle.settings in other tabs.
export type CycleSettingsProps = { workspaceId: string; canManage: boolean };

type Draft = { weeks: number; startDay: number; timeZone: string; rollover: boolean };

export function deviceTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

function timeZones(current: string): string[] {
  let zones: string[] = [];
  try { zones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { zones = []; }
  return [...new Set(["UTC", current, deviceTimeZone(), ...zones])].sort((a, b) => a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b));
}

const draftOf = (data: CycleSettingsData): Draft => ({
  weeks: data.weeks,
  startDay: data.startDay,
  // Defaults to the manager's own zone (F10.1).
  timeZone: data.timeZone ?? deviceTimeZone(),
  rollover: data.rollover,
});

const fieldClasses = "mt-1.5 min-h-10 w-full rounded-[10px] border border-control-border bg-surface px-3 text-sm text-text-primary disabled:opacity-60";

export function CycleSettings({ workspaceId, canManage }: CycleSettingsProps) {
  const settings = useCycleSettings(workspaceId);
  if (settings.error) {
    if (settings.error.data?.code === "SERVICE_UNAVAILABLE") return null;
    return <section aria-labelledby="cycles-title" className="mt-8">
      <h2 id="cycles-title" className="type-canopy-label m-0">Cycles</h2>
      <div className="mt-3"><ErrorState title="Could not load cycle settings" description="Please try again in a moment." onRetry={() => void settings.refetch()} retrying={settings.isFetching} /></div>
    </section>;
  }
  if (!settings.data) return null;
  return <CycleSettingsForm workspaceId={workspaceId} data={settings.data} editable={canManage && settings.data.canManage} />;
}

function CycleSettingsForm({ workspaceId, data, editable }: { workspaceId: string; data: CycleSettingsData; editable: boolean }) {
  const ids = { weeks: useId(), day: useId(), zone: useId(), rollover: useId(), hint: useId() };
  const update = useUpdateCycleSettings(workspaceId);
  const [draft, setDraft] = useState<Draft>(() => draftOf(data));
  // Turning on shows the fields first; nothing is saved until "Turn on cycles".
  const [opening, setOpening] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  // The saved values changed (here or in another tab): the fields follow them.
  const version = `${data.enabled}-${data.weeks}-${data.startDay}-${data.timeZone}-${data.rollover}`;
  const [synced, setSynced] = useState(version);
  if (synced !== version) {
    setSynced(version);
    setDraft(draftOf(data));
  }
  const zones = useMemo(() => timeZones(draft.timeZone), [draft.timeZone]);
  const showFields = data.enabled || opening;
  const savedDraft = draftOf(data);
  const dirty = data.enabled && (draft.weeks !== savedDraft.weeks || draft.startDay !== savedDraft.startDay || draft.timeZone !== savedDraft.timeZone || draft.rollover !== savedDraft.rollover);
  const error = cycleError(update.error, "Could not save. Please try again.");
  const busy = update.isPending;

  const save = (enabled: boolean, message: string) => {
    setSaved(null);
    update.mutate(enabled ? { workspaceId, enabled, ...draft } : { workspaceId, enabled }, {
      onSuccess: () => { setSaved(message); setOpening(false); setConfirmOff(false); },
    });
  };
  const set = <K extends keyof Draft>(field: K, value: Draft[K]) => { setSaved(null); setDraft((current) => ({ ...current, [field]: value })); };

  return <section aria-labelledby="cycles-title" className="mt-8">
    <h2 id="cycles-title" className="type-canopy-label m-0">Cycles</h2>
    <p className="m-0 mt-1.5 max-w-[60ch] text-[0.8125rem] leading-6 text-text-muted">Fixed-length periods your team plans tasks into. Commons starts and completes them on its own and reports the decisions they delivered.</p>
    <div className="mt-3 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className="m-0 flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
            Cycles
            <StatusPill tone={data.enabled ? "decided" : "neutral"} className="!py-px text-[11px]">{data.enabled ? "On" : "Off"}</StatusPill>
          </p>
          <p id={ids.hint} className="m-0 mt-1 text-[0.8125rem] leading-5 text-text-muted">
            {data.enabled
              ? `${lengthLabel(data.weeks)}, starting ${WEEKDAY_LABELS[data.startDay]} at 00:00 (${data.timeZone ?? "UTC"}). ${data.rollover ? "Unfinished tasks move to the next cycle." : "Unfinished tasks stay in their cycle."}`
              : "Turn on cycles to plan work in time boxes and see decision throughput per cycle."}
          </p>
        </div>
        {editable ? <button
          type="button"
          role="switch"
          aria-checked={showFields}
          aria-label="Cycles"
          aria-describedby={ids.hint}
          disabled={busy}
          onClick={() => {
            setSaved(null);
            if (data.enabled) setConfirmOff(true);
            else setOpening((current) => !current);
          }}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 ${showFields ? "border-transparent bg-brand-action" : "border-control-border bg-surface-active"}`}
        >
          <span aria-hidden="true" className={`inline-block size-[18px] rounded-full bg-surface shadow-card transition-transform duration-150 ease-out motion-reduce:transition-none ${showFields ? "translate-x-[22px]" : "translate-x-[3px]"}`} />
        </button> : null}
      </div>

      {showFields ? <div className="mt-5 border-t border-border-subtle pt-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor={ids.weeks} className="text-sm font-medium text-text-primary">Length</label>
            <select id={ids.weeks} value={draft.weeks} disabled={!editable || busy} onChange={(event) => set("weeks", Number(event.target.value))} className={fieldClasses}>
              {CYCLE_WEEKS.map((weeks) => <option key={weeks} value={weeks}>{lengthLabel(weeks)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={ids.day} className="text-sm font-medium text-text-primary">Start day</label>
            <select id={ids.day} value={draft.startDay} disabled={!editable || busy} onChange={(event) => set("startDay", Number(event.target.value))} className={fieldClasses}>
              {CYCLE_START_DAYS.map((day) => <option key={day} value={day}>{WEEKDAY_LABELS[day]}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2 lg:col-span-1">
            <label htmlFor={ids.zone} className="text-sm font-medium text-text-primary">Time zone</label>
            <select id={ids.zone} value={draft.timeZone} disabled={!editable || busy} onChange={(event) => set("timeZone", event.target.value)} className={fieldClasses}>
              {zones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
            </select>
          </div>
        </div>
        <label htmlFor={ids.rollover} className={`mt-4 flex min-h-11 items-start gap-3 rounded-[10px] border border-border-subtle px-3 py-2.5 ${editable ? "cursor-pointer hover:bg-surface-hover" : ""}`}>
          <input id={ids.rollover} type="checkbox" checked={draft.rollover} disabled={!editable || busy} onChange={(event) => set("rollover", event.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
          <span className="min-w-0 text-sm">
            <span className="block font-medium text-text-primary">Move unfinished tasks to the next cycle</span>
            <span className="block text-xs leading-5 text-text-muted">At a cycle&rsquo;s end its open tasks carry over, and its report counts them as carried over.</span>
          </span>
        </label>
        {data.enabled && editable ? <p className="m-0 mt-3 text-xs leading-5 text-text-muted">A new length, start day or time zone applies from the next cycle that hasn&rsquo;t started. Its tasks stay planned.</p> : null}
        {editable ? <div className="mt-4 flex flex-wrap items-center gap-2">
          {data.enabled
            ? <Button variant="primary" disabled={!dirty || busy} onClick={() => save(true, "Saved. Upcoming cycles follow the new settings.")}>{busy ? "Saving…" : "Save changes"}</Button>
            : <>
              <Button variant="primary" disabled={busy} onClick={() => save(true, "Cycles are on. The current cycle and the next two are ready.")}>{busy ? "Turning on…" : "Turn on cycles"}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setOpening(false); setDraft(draftOf(data)); }}>Cancel</Button>
            </>}
        </div> : null}
      </div> : null}

      {error ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{error}</p> : null}
      {saved && !error ? <p role="status" className="m-0 mt-3 text-[0.8125rem] text-text-secondary">{saved}{data.enabled ? <> <Link href={`/workspace/${workspaceId}/cycles`} className="text-brand-link underline-offset-4 hover:underline">Open cycles</Link></> : null}</p> : null}
      {!editable ? <p className="m-0 mt-4 border-t border-border-subtle pt-3 text-[0.8125rem] text-text-muted">Only admins and the owner can change this.</p> : null}
    </div>
    {confirmOff ? <Modal title="Turn off cycles?" onClose={() => setConfirmOff(false)} busy={busy} description="Upcoming cycles are deleted and their tasks lose the cycle. The current cycle completes now with its report. Past reports stay readable.">
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => setConfirmOff(false)}>Keep cycles on</Button>
        <Button variant="danger" disabled={busy} onClick={() => save(false, "Cycles are off. Past reports stay readable.")}>{busy ? "Turning off…" : "Turn off cycles"}</Button>
      </div>
      {error ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{error}</p> : null}
    </Modal> : null}
  </section>;
}
