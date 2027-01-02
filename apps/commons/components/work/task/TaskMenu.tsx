"use client";

import { Link2, MoreHorizontal, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { TaskDetail } from "@repo/validators/task";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { trpc } from "@/lib/trpc/api-client";
import { useCopied } from "./TaskHeader";

// The task page menu (work FRD, F3.5, FR-9): Copy link, and Delete for the
// task's creator or a manager (viewer.canDelete, checked again on the
// server), after a confirmation that names the key. Other tabs on the task
// show "This task was deleted." through task.changed.

export function TaskMenu({ workspaceId, task }: { workspaceId: string; task: Pick<TaskDetail, "id" | "key" | "title" | "viewer"> }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [copied, copy] = useCopied();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const remove = trpc.task.delete.useMutation();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const close = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const closeMenu = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const copyLink = async () => {
    closeMenu();
    await copy(`${window.location.origin}/workspace/${workspaceId}/tasks/${encodeURIComponent(task.key)}`);
  };

  const confirmDelete = async () => {
    try {
      await remove.mutateAsync({ workspaceId, taskId: task.id });
      await Promise.allSettled([utils.task.list.invalidate({ workspaceId }), utils.task.mine.invalidate()]);
      router.push(`/workspace/${workspaceId}/tasks`);
    } catch {
      // The message shows in the dialog.
    }
  };

  return <div className="relative">
    <button
      ref={trigger}
      type="button"
      onClick={() => setOpen((value) => !value)}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={`More actions for ${task.key}`}
      className="grid size-9 place-items-center rounded-sm border border-control-border pointer-coarse:size-11 bg-surface text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      <MoreHorizontal size={16} aria-hidden="true" />
    </button>
    <span className="sr-only" role="status">{copied ? "Link copied" : ""}</span>
    {open ? <div
      ref={menu}
      role="menu"
      aria-label={`Actions for ${task.key}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); closeMenu(); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
      }}
      className={`${floatPanelClasses} absolute right-0 z-30 mt-1.5 w-56 p-1.5`}
    >
      <button type="button" role="menuitem" onClick={() => void copyLink()} className={menuItemClasses}>
        <Link2 size={15} aria-hidden="true" />Copy link
      </button>
      {task.viewer.canDelete ? <button type="button" role="menuitem" onClick={() => { setOpen(false); setConfirming(true); }} className={`${menuItemClasses} text-danger hover:text-danger`}>
        <Trash2 size={15} aria-hidden="true" />Delete task
      </button> : null}
    </div> : null}
    {confirming ? <Modal
      title={`Delete ${task.key}?`}
      description={<>“{task.title}”, its comments, history and links are removed. Its number is not reused.</>}
      onClose={() => { setConfirming(false); remove.reset(); }}
      busy={remove.isPending}
      initialFocus="[data-autofocus]"
    >
      {remove.error ? <p role="alert" className="mb-4 text-sm text-danger">{remove.error.message || "Could not delete this task. Try again."}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => { setConfirming(false); remove.reset(); }} disabled={remove.isPending} data-autofocus>Keep task</Button>
        <Button variant="danger" onClick={() => void confirmDelete()} disabled={remove.isPending}>{remove.isPending ? "Deleting…" : `Delete ${task.key}`}</Button>
      </div>
    </Modal> : null}
  </div>;
}
