"use client";

// The decision picker (work FRD, FR-17): "Which decision does this serve?",
// searching the workspace's decisions by number and question; picking a
// superseded one offers its replacement. null is "No decision".
//
// Cross-row stub (row 1): row 2 replaces the body. Until then it renders nothing.
export type DecisionPickerProps = {
  workspaceId: string;
  value: string | null;
  onChange: (decisionId: string | null) => void;
  label?: string;
  disabled?: boolean;
};

export function DecisionPicker({ workspaceId, value, onChange, label, disabled }: DecisionPickerProps) {
  void workspaceId;
  void value;
  void onChange;
  void label;
  void disabled;
  return null;
}
