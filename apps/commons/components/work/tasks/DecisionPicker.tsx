"use client";

import { Scale } from "lucide-react";
import { useMemo, useState } from "react";

import type { DecisionOption } from "@repo/validators/task";
import { Button } from "@/components/ui/Button";
import { useDebounced } from "@/hooks/useDebounced";
import { useDecisionOptions } from "@/hooks/useTask";
import { ERROR_COPY } from "@/lib/work/labels";

import { ListboxMenu } from "./ListboxMenu";

// The decision picker (work FRD, FR-17): "Which decision does this serve?",
// searching the workspace's decisions by number and question; picking a
// superseded one offers its replacement. null is "No decision".
export type DecisionPickerProps = {
  workspaceId: string;
  value: string | null;
  onChange: (decisionId: string | null) => void;
  label?: string;
  disabled?: boolean;
  variant?: "chip" | "field";
};

const NONE = "__none__";
const STATUS_WORDS: Record<DecisionOption["status"], string> = { PROPOSED: "Proposal", DECIDED: "Decided", SUPERSEDED: "Replaced" };

export function decisionName(decision: Pick<DecisionOption, "number" | "question">): string {
  return decision.number ? `D${decision.number} · ${decision.question}` : decision.question;
}

export function DecisionPicker({ workspaceId, value, onChange, label = "Which decision does this serve?", disabled, variant = "field" }: DecisionPickerProps) {
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 200);
  const options = useDecisionOptions(workspaceId, debounced, true, value);
  // The unfiltered list names the value (it comes first), after a search narrows the list.
  const selectedQuery = useDecisionOptions(workspaceId, "", Boolean(value), value);
  const [known, setKnown] = useState<DecisionOption | null>(null);
  const [replaced, setReplaced] = useState<DecisionOption | null>(null);
  const list = useMemo(() => options.data ?? [], [options.data]);
  const selected = value ? list.find((decision) => decision.id === value) ?? (known?.id === value ? known : null) ?? selectedQuery.data?.find((decision) => decision.id === value) ?? null : null;

  const choose = (decisionId: string) => {
    if (decisionId === NONE) { setReplaced(null); onChange(null); return; }
    const decision = list.find((item) => item.id === decisionId);
    if (!decision) return;
    setKnown(decision);
    // FR-17: a replaced decision offers its replacement first.
    if (decision.status === "SUPERSEDED" && decision.replacement) setReplaced(decision);
    else setReplaced(null);
    onChange(decision.id);
  };

  return <div className="min-w-0">
    <ListboxMenu<string>
      label={`${label} ${selected ? decisionName(selected) : "No decision"}`}
      value={value ?? NONE}
      options={[
        { value: NONE, label: "No decision" },
        ...list.map((decision) => ({ value: decision.id, label: decisionName(decision), hint: STATUS_WORDS[decision.status] })),
      ]}
      onChange={choose}
      onQueryChange={setQuery}
      disabled={disabled}
      variant={variant}
      filterPlaceholder="Search by number or question…"
      emptyText={options.isFetching ? "Searching…" : "No decision matches"}
      trigger={<>
        <Scale size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
        <span className={`truncate ${selected ? "text-text-primary" : "text-text-muted"}`}>{selected ? decisionName(selected) : "No decision"}</span>
      </>}
    />
    {replaced?.replacement && value === replaced.id ? <div role="alert" className="mt-2 rounded-lg border-l-2 border-attention bg-attention-soft px-3 py-2 text-[0.8125rem] leading-5 text-text-primary">
      <p className="m-0">{ERROR_COPY.supersededPick(replaced.replacement.question)}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => {
          const next = replaced.replacement!;
          setReplaced(null);
          onChange(next.id);
        }}>Link the new decision</Button>
        <Button size="sm" variant="ghost" onClick={() => setReplaced(null)}>Keep this one</Button>
      </div>
    </div> : null}
  </div>;
}
