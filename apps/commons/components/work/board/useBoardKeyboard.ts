"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import type { BoardColumn, BoardGroup } from "@repo/validators/task";
import { applyMove, spotAnnouncement, spotOf, stepSpot, type BoardSpot, type BoardStep } from "@/lib/work/board";

// The keyboard pick-up pattern (work FRD, F9.3, FR-36; NFR-5): on a focused
// card, Space picks it up, the arrows move it across columns and positions,
// Space drops it and Esc puts it back. Each step is announced in a polite
// live region ("COM-42, In progress, position 2 of 5"). While a card is up
// the board shows it where it would land, and focus stays on it.

const STEPS: Record<string, BoardStep> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

export type PickedCard = { taskId: string; key: string; origin: BoardSpot; spot: BoardSpot };

export function useBoardKeyboard({ columns, group, onDrop, enabled = true }: {
  columns: readonly BoardColumn[];
  group: BoardGroup;
  onDrop: (taskId: string, spot: BoardSpot) => void;
  enabled?: boolean;
}) {
  const [picked, setPicked] = useState<PickedCard | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const focusRef = useRef<string | null>(null);

  // What the board shows: the picked card at its current spot.
  const shown = useMemo(
    () => (picked ? applyMove(columns, group, picked.taskId, picked.spot) : [...columns]),
    [columns, group, picked],
  );

  // Focus follows the card when a step re-renders it in another column.
  useEffect(() => {
    const id = focusRef.current;
    if (!id) return;
    focusRef.current = null;
    document.querySelector<HTMLElement>(`[data-card-id="${id}"] a`)?.focus();
  });

  const cancel = useCallback(() => {
    if (!picked) return;
    setAnnouncement(`${picked.key} put back. ${spotAnnouncement(columns, picked.taskId, picked.key, picked.origin)}.`);
    focusRef.current = picked.taskId;
    setPicked(null);
  }, [columns, picked]);

  const onCardKeyDown = useCallback((taskId: string, key: string) => (event: KeyboardEvent<HTMLElement>) => {
    if (!enabled || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      if (!picked) {
        const origin = spotOf(columns, taskId);
        if (!origin) return;
        setPicked({ taskId, key, origin, spot: origin });
        setAnnouncement(`${key} picked up. ${spotAnnouncement(columns, taskId, key, origin)}. Use the arrow keys to move, Space to drop, Escape to cancel.`);
        return;
      }
      if (picked.taskId !== taskId) return;
      const { spot, origin } = picked;
      setPicked(null);
      focusRef.current = taskId;
      const moved = spot.column !== origin.column || spot.index !== origin.index;
      setAnnouncement(moved ? `${key} dropped. ${spotAnnouncement(columns, taskId, key, spot)}.` : `${key} dropped where it was.`);
      if (moved) onDrop(taskId, spot);
      return;
    }
    if (!picked || picked.taskId !== taskId) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      return;
    }
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const spot = stepSpot(columns, taskId, picked.spot, step);
    if (spot.column === picked.spot.column && spot.index === picked.spot.index) {
      setAnnouncement(`${spotAnnouncement(columns, taskId, key, spot)}. It can't go further that way.`);
      return;
    }
    focusRef.current = taskId;
    setPicked({ ...picked, spot });
    setAnnouncement(spotAnnouncement(columns, taskId, key, spot));
  }, [cancel, columns, enabled, onDrop, picked]);

  // Losing focus (clicking elsewhere) puts the card back.
  const onBlurCard = useCallback((taskId: string) => {
    if (picked?.taskId === taskId && focusRef.current !== taskId) {
      window.setTimeout(() => {
        const active = document.activeElement?.closest("[data-card-id]")?.getAttribute("data-card-id");
        if (active !== taskId) setPicked((current) => (current?.taskId === taskId ? null : current));
      }, 0);
    }
  }, [picked]);

  return { picked, shown, announcement, setAnnouncement, onCardKeyDown, onBlurCard, cancel };
}
