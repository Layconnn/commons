// The small labels the meeting extensions draw inside the editor (knowledge
// FRD, F14 step 2): plain DOM for ProseMirror widgets, styled with the same
// Canopy tokens as StatusPill. Not editable and never part of the content.

export type ChipTone = "brand" | "neutral" | "attention";

const TONES: Record<ChipTone, string> = {
  brand: "bg-callout text-brand-link",
  neutral: "bg-surface-active text-text-secondary",
  attention: "bg-attention-soft text-attention-text",
};

export function chipElement(text: string, tone: ChipTone, title?: string): HTMLElement {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.className = `mx-1 inline-flex select-none items-center rounded-md px-1.5 align-[0.1em] font-sans text-[0.6875rem] font-medium leading-[1.125rem] ${TONES[tone]}`;
  chip.textContent = text;
  if (title) chip.title = title;
  return chip;
}

export function chipGroup(chips: HTMLElement[]): HTMLElement {
  const group = document.createElement("span");
  group.contentEditable = "false";
  group.className = "ml-1 inline-flex flex-wrap items-center";
  group.setAttribute("data-meeting-chips", "");
  for (const chip of chips) group.append(chip);
  return group;
}
