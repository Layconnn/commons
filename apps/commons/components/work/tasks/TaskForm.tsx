"use client";

import { useEffect } from "react";

import type { CreateTaskResult, TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";

// The task form (work FRD, F1, FR-1, FR-17, FR-34): a dialog on wider screens
// and a full-screen sheet on phones. "Which decision does this serve?" comes
// first; context fills what it can (a project, its only decision, a cycle, a
// status column, a message or comment as the source). Create keeps it open
// with "Create more" checked.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then it renders nothing.
export type TaskFormDefaults = {
  title?: string;
  description?: string;
  status?: TaskStatusValue;
  priority?: TaskPriorityValue;
  assigneeId?: string | null;
  dueOn?: string | null;
  decisionId?: string | null;
  projectId?: string | null;
  cycleId?: string | null;
  source?: { kind: "MESSAGE" | "COMMENT"; id: string };
};

export type TaskFormProps = {
  workspaceId: string;
  open: boolean;
  onClose: () => void;
  defaults?: TaskFormDefaults;
  onCreated?: (task: CreateTaskResult) => void;
};

export function TaskForm({ workspaceId, open, onClose, defaults, onCreated }: TaskFormProps) {
  void workspaceId;
  void open;
  void onClose;
  void defaults;
  void onCreated;
  return null;
}

// The C shortcut on the Tasks page, a project, a cycle or a decision record
// (F1.1): opens the form unless the person is typing. Row 2 fills it.
export function useCreateTaskShortcut(onOpen: () => void, enabled = true) {
  useEffect(() => {
    void onOpen;
    void enabled;
  }, [onOpen, enabled]);
}
