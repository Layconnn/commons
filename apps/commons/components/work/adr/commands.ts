import type { CommandContext, CommandItem } from "@/components/command/commandItems";
import { parseDecisionNumber } from "@/lib/work/adr";

// Decisions by number in Cmd-K (work FRD, FR-71): "decision 7" or "D7" opens
// decision 7 of the current workspace. The number page resolves it and says
// so when there is none.
export function decisionNumberItems(context: CommandContext): CommandItem[] {
  const ws = context.workspace;
  const number = parseDecisionNumber(context.query ?? "");
  if (!ws || number === null) return [];
  return [{
    id: `decision-number-${number}`,
    group: "Decisions",
    label: `Open decision ${number}`,
    hint: ws.name,
    // Every way of typing it matches: "decision 7", "d7", "D-7".
    keywords: `decision ${number} d${number} d-${number} #${number} adr`,
    href: `/workspace/${ws.id}/d/${number}`,
  }];
}
