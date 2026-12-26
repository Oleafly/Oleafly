// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvalsReadRaw, approvalsWriteRaw } from "@/lib/tauri";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { createAppQueryClient } from "@/lib/query";
import { useApprovalModeStore } from "@/store/approval-mode";
import { useFilesStore } from "@/store/files";
import { ApprovalsFileEditor, approvalsExample } from "./ApprovalsFileEditor";

vi.mock("@/lib/tauri", () => ({
  approvalsReadRaw: vi.fn(),
  approvalsWriteRaw: vi.fn(),
  approvalsModeGet: vi.fn(async () => "approve-for-me"),
  approvalsModeSet: vi.fn(),
}));

const mockRead = vi.mocked(approvalsReadRaw);
const mockWrite = vi.mocked(approvalsWriteRaw);

function renderEditor() {
  return render(
    <QueryClientProvider client={createAppQueryClient()}>
      <ApprovalsFileEditor />
    </QueryClientProvider>,
  );
}

function editorText(): string {
  const host = screen.getByTestId("approvals-file-source");
  return host.querySelector(".cm-content")?.textContent ?? "";
}

describe("ApprovalsFileEditor", () => {
  beforeEach(() => {
    mockRead.mockReset().mockResolvedValue('["$approval_modes"]\nproj-1 = "custom"\n');
    mockWrite.mockReset().mockResolvedValue([]);
    useFilesStore.setState({ projectId: "proj-1", projectName: "Grant proposal" });
  });

  it("loads the file into a highlighted editor and explains the project id", async () => {
    renderEditor();

    await waitFor(() => expect(editorText()).toContain("$approval_modes"));
    expect(screen.getByTestId("approvals-file-save")).toBeDisabled();
    fireEvent.click(screen.getByText(enSettings.ai.approvals.file.helpToggle));
    expect(screen.getByText("proj-1", { selector: "code" })).toBeInTheDocument();
    expect(screen.getByText('"custom"', { selector: "code" })).toBeInTheDocument();
  });

  it("shows a rule removed elsewhere in the app, so Save cannot put it back", async () => {
    mockRead.mockResolvedValueOnce('[proj-1]\ndelete_file = "deny"\n');
    renderEditor();
    await waitFor(() => expect(editorText()).toContain("delete_file"));

    mockRead.mockResolvedValue("");
    act(() => useApprovalModeStore.getState().fileChanged());

    await waitFor(() => expect(editorText()).not.toContain("delete_file"));
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("approvals-file-save")).toBeDisabled();
  });

  it("keeps unsaved edits when the file changes underneath, and says so", async () => {
    renderEditor();
    await waitFor(() => expect(editorText()).toContain("$approval_modes"));
    fireEvent.click(screen.getByTestId("approvals-file-example"));
    await waitFor(() => expect(screen.getByTestId("approvals-file-save")).toBeEnabled());

    act(() => useApprovalModeStore.getState().fileChanged());

    expect(await screen.findByText(enSettings.ai.approvals.file.changedElsewhere)).toBeInTheDocument();
    expect(editorText()).toContain("run_command");
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it("inserts an example for the open project and saves it through the backend", async () => {
    renderEditor();
    await waitFor(() => expect(editorText()).toContain("$approval_modes"));

    fireEvent.click(screen.getByTestId("approvals-file-example"));
    await waitFor(() => expect(screen.getByTestId("approvals-file-save")).toBeEnabled());
    fireEvent.click(screen.getByTestId("approvals-file-save"));

    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1));
    const saved = mockWrite.mock.calls[0][0];
    expect(saved).toContain(approvalsExample("proj-1"));
    await waitFor(() =>
      expect(screen.getByTestId("approvals-file-message").textContent).toContain(
        enSettings.ai.approvals.file.saved,
      ),
    );
  });

  it("shows each warning the backend has about a file it saved, next to Saved", async () => {
    mockWrite.mockResolvedValue([
      "The tool name write_files isn't one Oleafly knows, so the rule does nothing.",
      "The project nope-123 isn't in your library.",
    ]);
    renderEditor();
    await waitFor(() => expect(editorText()).toContain("$approval_modes"));
    fireEvent.click(screen.getByTestId("approvals-file-example"));
    await waitFor(() => expect(screen.getByTestId("approvals-file-save")).toBeEnabled());
    fireEvent.click(screen.getByTestId("approvals-file-save"));
    await waitFor(() =>
      expect(screen.getByTestId("approvals-file-message").textContent).toContain(enSettings.ai.approvals.file.saved),
    );
    const warnings = screen.getByTestId("approvals-file-warnings");
    expect(warnings).toHaveTextContent("The tool name write_files isn't one Oleafly knows");
    expect(warnings).toHaveTextContent("The project nope-123 isn't in your library.");
    for (const item of warnings.querySelectorAll("li")) expect(item.className).not.toMatch(/\b(ring|outline)-/);
    fireEvent.click(screen.getByTestId("approvals-file-reload"));
    await waitFor(() => expect(screen.queryByTestId("approvals-file-warnings")).toBeNull());
  });

  it("shows the backend's validation error and keeps the text", async () => {
    mockWrite.mockRejectedValue("The file is not valid: expected newline at line 2");
    renderEditor();
    await waitFor(() => expect(editorText()).toContain("$approval_modes"));

    fireEvent.click(screen.getByTestId("approvals-file-example"));
    await waitFor(() => expect(screen.getByTestId("approvals-file-save")).toBeEnabled());
    fireEvent.click(screen.getByTestId("approvals-file-save"));

    await waitFor(() =>
      expect(screen.getByTestId("approvals-file-message").textContent).toContain("not valid"),
    );
    expect(editorText()).toContain("run_command");
  });
});
