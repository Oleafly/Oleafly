// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ openProjectLocation: vi.fn(async () => true) }));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.openProjectLocation }));

import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { ToolApprovalRequest } from "@/lib/ai-tools";
import { useFilesStore } from "@/store/files";
import { useMcpApprovalStore } from "@/store/mcp-approvals";
import { ExternalToolApprovals } from "./ExternalToolApprovals";

const row = enAi.approvalRow;

function ask(req: Partial<ToolApprovalRequest>) {
  let decision!: Promise<boolean>;
  act(() => {
    decision = useMcpApprovalStore.getState().request({ summary: "Run", ...req } as ToolApprovalRequest);
  });
  return decision;
}

function openMore() {
  fireEvent.pointerDown(screen.getByRole("button", { name: row.more }), { button: 0, ctrlKey: false, pointerType: "mouse" });
}

afterEach(() => {
  act(() => useMcpApprovalStore.getState().cancelAll());
  mocks.openProjectLocation.mockClear();
  useFilesStore.setState({ tree: [] });
});

describe("ExternalToolApprovals", () => {
  it("stays hidden with nothing to approve", () => {
    const { container } = render(<ExternalToolApprovals />);
    expect(container).toBeEmptyDOMElement();
  });

  it("floats one strip for the oldest request, counts the queue and answers them in turn", async () => {
    render(<ExternalToolApprovals />);
    const first = ask({ tool: "run_command", summary: "$ make", command: "make" });
    const second = ask({ tool: "delete_file", summary: "Delete notes.tex", path: "notes.tex" });

    const panel = await screen.findByTestId("mcp-approval-panel");
    const strip = await within(panel).findByTestId("approval-strip");
    expect(strip).toHaveAccessibleName(`${row.kind.command} · ${row.mcpClient}`);
    expect(within(strip).getByText("make")).toBeInTheDocument();
    expect(within(strip).getByText(row.count.replace("{{index}}", "1").replace("{{total}}", "2"))).toBeInTheDocument();
    expect(within(strip).queryByRole("button", { name: row.more })).toBeNull();
    fireEvent.click(screen.getByTestId("approval-approve"));
    await expect(first).resolves.toBe(true);

    expect(screen.getByTestId("approval-strip")).toHaveAccessibleName(`${row.kind.edit} · ${row.mcpClient}`);
    expect(screen.queryByText(/ of /)).toBeNull();
    fireEvent.click(screen.getByTestId("approval-decline"));
    await expect(second).resolves.toBe(false);
    expect(screen.queryByTestId("mcp-approval-panel")).toBeNull();
  });

  it("can allow file writes for the rest of the session and says so on later requests", async () => {
    render(<ExternalToolApprovals />);
    const write = ask({ tool: "write_file", summary: "Write main.tex", path: "main.tex" });

    await screen.findByTestId("approval-strip");
    openMore();
    fireEvent.click(screen.getByTestId("approval-session"));

    await expect(write).resolves.toBe(true);
    expect(useMcpApprovalStore.getState().sessionAutoApprove).toBe(true);
    await expect(ask({ tool: "write_file", summary: "Write again", path: "main.tex" })).resolves.toBe(true);
    expect(screen.queryByTestId("mcp-approval-panel")).toBeNull();

    const remove = ask({ tool: "delete_file", summary: "Delete notes.tex" });
    fireEvent.click(await screen.findByRole("button", { name: row.showDetails }));
    expect(await screen.findByText(enAi.approval.sessionAutoApprove)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("approval-decline"));
    await expect(remove).resolves.toBe(false);
  });

  it("opens a file the request changes at its first changed line without taking focus", async () => {
    useFilesStore.setState({ tree: [{ path: "main.tex", is_dir: false }] });
    render(<ExternalToolApprovals />);
    const write = ask({
      tool: "replace_in_file",
      summary: "Edit main.tex",
      path: "main.tex",
      diff: { path: "main.tex", oldText: "a\nb", newText: "a\nB" },
    });

    await vi.waitFor(() =>
      expect(mocks.openProjectLocation).toHaveBeenCalledExactlyOnceWith(
        { path: "main.tex", line: 2 },
        { opener: "assistant", showEditor: false, keepFocus: true },
      ),
    );
    fireEvent.click(await screen.findByTestId("approval-decline"));
    await expect(write).resolves.toBe(false);
  });
});
