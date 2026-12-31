"use client";

import { Check, GitBranch } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { branchName } from "@/lib/work/keys";

// Copy branch name (work FRD, F3.3, FR-55): "com-42-add-search-index"
// (lib/work/keys.ts branchName), which links the pull request to the task
// when used as its branch. The result is announced; when the clipboard is
// blocked, the name shows so it can be copied by hand.
export type CopyBranchNameProps = { prefix: string; number: number; title: string };

export function CopyBranchName({ prefix, number, title }: CopyBranchNameProps) {
  const name = branchName(prefix, number, title);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(name);
      setState("copied");
    } catch {
      setState("failed");
    }
  };

  return <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
    <Button variant="secondary" onClick={() => void copy()} title={name}
      icon={state === "copied" ? <Check size={15} aria-hidden="true" /> : <GitBranch size={15} aria-hidden="true" />}>
      {state === "copied" ? "Copied" : "Copy branch name"}
    </Button>
    <span role="status" className="sr-only">{state === "copied" ? `Copied branch name ${name}` : ""}</span>
    {state === "failed" ? <code className="min-w-0 rounded-md bg-surface-active px-2 py-1 font-mono text-xs text-text-primary wrap-anywhere">{name}</code> : null}
  </span>;
}
