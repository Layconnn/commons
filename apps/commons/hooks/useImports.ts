"use client";

import type { ImportJobView } from "@repo/validators/enterprise";
import { useCallback, useEffect, useRef, useState } from "react";

import { sendBatches } from "@/lib/imports/send";
import { dropOldPlans, dropPlan, loadPlan, savePlan } from "@/lib/imports/store";
import type { ImportPlan } from "@/lib/imports/types";
import { trpc } from "@/lib/trpc/api-client";

// Imports (H7 FRD, F8; FR-49 to FR-55). import.changed refreshes these in
// every tab (lib/live/rules.ts); here a change refreshes this tab at once.

export function useImports(workspaceId: string) {
  return trpc.importer.list.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) });
}

export function useImportSource(workspaceId: string, target: { pageId: string } | { taskId: string }) {
  // Where something came from never changes.
  return trpc.importer.source.useQuery({ workspaceId, ...target }, { staleTime: Infinity, retry: false });
}

export function useImportActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => utils.importer.list.invalidate({ workspaceId });
  return {
    start: trpc.importer.start.useMutation({ onSuccess: () => { void refresh(); } }),
    cancel: trpc.importer.cancel.useMutation({ onSuccess: (job) => { void dropPlan(job.id); void refresh(); } }),
    undo: trpc.importer.undo.useMutation({ onSuccess: () => { void refresh(); } }),
  };
}

export type ImportRun = { jobId: string; state: "sending" | "stopped" | "done"; error: string | null };

// Sends one import's batches while the page is open. Leaving the page stops
// after the batch on its way; Resume goes on from the last one confirmed.
export function useImportRun(workspaceId: string) {
  const utils = trpc.useUtils();
  const addBatch = trpc.importer.addBatch.useMutation();
  const finish = trpc.importer.finish.useMutation();
  const [run, setRun] = useState<ImportRun | null>(null);
  const controller = useRef<AbortController | null>(null);
  const sendRef = useRef(addBatch.mutateAsync);
  const finishRef = useRef(finish.mutateAsync);
  useEffect(() => {
    sendRef.current = addBatch.mutateAsync;
    finishRef.current = finish.mutateAsync;
  });
  useEffect(() => {
    void dropOldPlans();
    return () => controller.current?.abort();
  }, []);

  const begin = useCallback(async (job: Pick<ImportJobView, "id" | "lastBatch">, plan: ImportPlan) => {
    controller.current?.abort();
    const own = new AbortController();
    controller.current = own;
    setRun({ jobId: job.id, state: "sending", error: null });
    await savePlan(job.id, plan);
    try {
      const outcome = await sendBatches(plan, job.lastBatch, {
        signal: own.signal,
        send: (batch, items) => sendRef.current({ jobId: job.id, batch, items }),
        onSent: (batch) => {
          // Progress at once in this tab; others hear import.changed.
          utils.importer.list.setData({ workspaceId }, (jobs) => jobs?.map((entry) => {
            if (entry.id !== job.id || entry.lastBatch >= batch) return entry;
            const created = { ...entry.created };
            for (const item of plan.batches[batch - 1]!) created[`${item.type}s`] += 1;
            return { ...entry, created, lastBatch: batch };
          }));
        },
      });
      if (outcome === "paused") return;
      await finishRef.current({ jobId: job.id, warnings: plan.warnings.slice(0, 200).map((warning) => warning.slice(0, 300)) });
      await dropPlan(job.id);
      if (!own.signal.aborted) setRun({ jobId: job.id, state: "done", error: null });
    } catch (error) {
      if (!own.signal.aborted) setRun({ jobId: job.id, state: "stopped", error: importError(error as Parameters<typeof importError>[0], "The import stopped. Check your connection, then resume it.") });
    } finally {
      void utils.importer.list.invalidate({ workspaceId });
    }
  }, [utils, workspaceId]);

  const pause = useCallback(() => {
    controller.current?.abort();
    setRun((current) => (current ? { ...current, state: "stopped", error: null } : null));
  }, []);

  // False when this browser doesn't have the import's batches.
  const resume = useCallback(async (job: ImportJobView): Promise<boolean> => {
    const plan = await loadPlan(job.id);
    if (!plan) return false;
    void begin(job, plan);
    return true;
  }, [begin]);

  const clear = useCallback(() => { controller.current?.abort(); setRun(null); }, []);
  return { run, begin, pause, resume, clear };
}

// A plain sentence for an import mutation's error.
export function importError(error: { data?: { code?: string } | null; message?: string } | null | undefined, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Please wait a moment and try again.";
  // Input checks answer with a list of problems, not a sentence.
  if ((code === "BAD_REQUEST" || code === "CONFLICT" || code === "NOT_FOUND" || code === "PRECONDITION_FAILED" || code === "FORBIDDEN") && error.message && !error.message.startsWith("[")) return error.message;
  return fallback;
}
