import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ enabled: undefined as boolean | undefined, guest: false }));
vi.mock("@/hooks/useAttachments", async (load) => ({
  ...(await load<object>()),
  useAttachmentConfig: () => ({ data: state.enabled === undefined ? undefined : { enabled: state.enabled } }),
}));
vi.mock("@/components/guests/GuestContext", () => ({ useViewerIsGuest: () => state.guest }));

import { AttachmentComposer } from "@/components/files/AttachmentComposer";

afterEach(cleanup);

const uploader = { items: [], attachmentIds: [], notice: null, add: vi.fn(), remove: vi.fn(), retry: vi.fn(), reset: vi.fn() } as unknown as Parameters<typeof AttachmentComposer>[0]["uploader"];
const view = (actions?: React.ReactNode) => <AttachmentComposer uploader={uploader} actions={actions}><textarea aria-label="Message" /></AttachmentComposer>;

// Replacing the field while someone types loses the focus and the words.
it.each([["on their own", undefined], ["beside the form's buttons", <button key="send" type="button">Send</button>]])("keeps the same field, focus and text as it learns whether files are allowed and who is writing (files %s)", (_place, actions) => {
  state.enabled = undefined;
  state.guest = false;
  const { rerender } = render(view(actions));
  const field = screen.getByLabelText<HTMLTextAreaElement>("Message");
  field.focus();
  fireEvent.change(field, { target: { value: "Hello" } });

  state.enabled = true;
  rerender(view(actions));
  expect(screen.getByRole("button", { name: "Attach files" })).toBeTruthy();
  expect(screen.getByLabelText("Message")).toBe(field);

  state.guest = true;
  rerender(view(actions));
  expect(screen.queryByRole("button", { name: "Attach files" })).toBeNull();
  expect(screen.getByLabelText("Message")).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Hello");

  // A guest's dropped file is not taken.
  fireEvent.drop(field, { dataTransfer: { files: [new File(["x"], "x.png")], types: ["Files"] } });
  expect(uploader.add).not.toHaveBeenCalled();
});
