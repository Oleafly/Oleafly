// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enEditor from "@/i18n/locales/en/editor.json" with { type: "json" };
import enIntelligence from "@/i18n/locales/en/intelligence.json" with { type: "json" };
import { LATEX_ENGINE } from "@/lib/document-engine";
import { EMPTY_DOCUMENT_STATS } from "@/lib/document-stats";
import type { DocumentEngineDescriptor, ProjectTrust } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useFolderAccessStore } from "@/store/folder-access";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { useProjectInfoPanelStore } from "@/store/project-info-panel";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { useProofreadingStore } from "@/store/proofreading";
import { useSettingsStore } from "@/store/settings";
import { ProjectInfoButton, ProjectInfoContent } from "./ProjectInfo";

const mocks = vi.hoisted(() => ({
  collectProjectInfo: vi.fn(),
  applyShellEscape: vi.fn(),
  revokeFolderTrust: vi.fn(),
  trustFolder: vi.fn(),
  projectTrustState: vi.fn(),
  getProjectEngine: vi.fn(),
  notifyError: vi.fn(),
}));

vi.mock("@/components/editor/project-info-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/editor/project-info-data")>()),
  collectProjectInfo: mocks.collectProjectInfo,
}));
vi.mock("@/lib/latex-compile-actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/latex-compile-actions")>()),
  applyShellEscape: mocks.applyShellEscape,
}));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  revokeFolderTrust: mocks.revokeFolderTrust,
  trustFolder: mocks.trustFolder,
  projectTrustState: mocks.projectTrustState,
  getProjectEngine: mocks.getProjectEngine,
}));
vi.mock("@/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/toast")>()),
  notifyError: mocks.notifyError,
}));
import {
  LanguageServiceRuntimeUnavailable,
  offerLanguageServiceSetup,
} from "./LanguageServiceRuntimeBoundary";

const SNAPSHOT = {
  root: "/books/guide/main.tex",
  fileCount: 3,
  unreadable: ["missing-a.tex", "missing-b.tex"],
  stats: {
    ...EMPTY_DOCUMENT_STATS,
    words: 42,
    wordsInText: 30,
    wordsInHeaders: 7,
    wordsOutsideText: 5,
    characters: 240,
    lines: 12,
  },
  selectionWords: 4,
};

const IDLE = {
  phase: "idle" as const,
  identity: null,
  message: null,
  diagnosticCount: 0,
  diagnostics: [],
  truncated: false,
  activeDictionaryLocale: null,
  retryable: true,
};

describe("ProjectInfoContent", () => {
  beforeEach(() => {
    useFilesStore.setState({ activePath: "chapters/intro.tex" });
    useSettingsStore.setState({ spellcheck: true, harper: true });
    useProofreadingStore.setState({ source: IDLE });
  });

  it("shows loading state before document statistics arrive", () => {
    render(<ProjectInfoContent snapshot={null} surface="source" />);

    expect(screen.getByText("Counting…")).toBeInTheDocument();
    expect(screen.getByText("Counting the document…")).toBeInTheDocument();
  });

  it("renders document, selection, unreadable-file, and proofreading details", () => {
    useProofreadingStore.setState({
      source: {
        ...IDLE,
        phase: "partial",
        diagnosticCount: 2,
        diagnostics: [
          {
            from: 0,
            to: 4,
            message: "Spelling",
            kind: "Spelling",
            source: "hunspell",
            word: "teh",
            suggestions: [{ text: "the", kind: 0 }],
            rule: null,
          },
          {
            from: 5,
            to: 9,
            message: "Style",
            kind: "Grammar",
            source: "harper",
            word: "very",
            suggestions: [],
            rule: null,
          },
        ],
        truncated: true,
      },
    });

    render(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);

    expect(screen.getByText("main.tex · 3 files")).toBeInTheDocument();
    expect(screen.getByText("Selection")).toBeInTheDocument();
    expect(screen.getByText(/2 included files could not be read/u)).toBeInTheDocument();
    expect(screen.getByText("Proofreading · intro.tex")).toBeInTheDocument();
    expect(screen.getByText("Spelling")).toBeInTheDocument();
    expect(screen.getByText("Grammar & style")).toBeInTheDocument();
    expect(screen.getByText(/findings list is truncated/u)).toBeInTheDocument();
  });

  it("covers disabled, checking, and unavailable proofreading states", () => {
    useSettingsStore.setState({ spellcheck: false, harper: false });
    const view = render(
      <ProjectInfoContent
        snapshot={{ ...SNAPSHOT, fileCount: 1, unreadable: [], selectionWords: null }}
        surface="source"
      />,
    );
    expect(screen.getByText("Off")).toBeInTheDocument();
    expect(screen.getByText("main.tex")).toBeInTheDocument();

    act(() => {
      useSettingsStore.setState({ spellcheck: true });
      useProofreadingStore.setState({ source: { ...IDLE, phase: "loading" } });
    });
    expect(screen.getByText("Checking…")).toBeInTheDocument();

    act(() => {
      useProofreadingStore.setState({ source: { ...IDLE, phase: "error" } });
    });
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    view.unmount();
  });

  it("says why proofreading is unavailable in the panel", () => {
    const reasons = [
      ["too_large", enEditor.proofreading.tooLarge],
      ["unsupported", enEditor.proofreading.unsupported],
      ["error", enEditor.proofreading.error],
      ["unavailable", enEditor.proofreading.unavailable],
    ] as const;
    const view = render(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);
    for (const [phase, reason] of reasons) {
      act(() => {
        useProofreadingStore.setState({
          source: { ...IDLE, phase, message: "worker detail that stays in the log" },
        });
      });
      expect(screen.getByText(enEditor.projectInfo.proofreadingUnavailable)).toBeInTheDocument();
      expect(screen.getByText(reason)).toBeInTheDocument();
      expect(screen.queryByText("worker detail that stays in the log")).not.toBeInTheDocument();
    }
    view.unmount();
  });

  it("offers a reload in the panel when the language runtime could not load", () => {
    render(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);
    expect(screen.queryByTestId("language-runtime-unavailable")).toBeNull();

    render(<LanguageServiceRuntimeUnavailable />);

    expect(screen.getByTestId("language-runtime-unavailable")).toHaveTextContent(
      enIntelligence.languageService.runtimeUnavailable,
    );
    expect(
      screen.getByRole("button", { name: enIntelligence.languageService.reloadApp }),
    ).toBeInTheDocument();
  });

  it("offers language service setup in the panel and marks the toolbar button while it waits", async () => {
    const user = userEvent.setup();
    render(
      <>
        <ProjectInfoButton surface="source" />
        <ProjectInfoContent snapshot={SNAPSHOT} surface="source" />
      </>,
    );
    expect(screen.queryByTestId("language-service-setup")).toBeNull();
    expect(screen.queryByTestId("project-info-setup-marker")).toBeNull();

    const openSetup = vi.fn();
    let withdraw = () => {};
    act(() => {
      withdraw = offerLanguageServiceSetup(openSetup);
    });

    expect(screen.getByTestId("language-service-setup")).toHaveTextContent(
      enIntelligence.languageService.setupRequired,
    );
    expect(screen.getByTestId("project-info-setup-marker")).toBeInTheDocument();
    act(() => {
      useSettingsStore.setState({ wordCountOpen: true });
    });
    await user.click(
      screen.getByRole("button", { name: enIntelligence.languageService.setUp }),
    );
    expect(openSetup).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().wordCountOpen).toBe(false);

    act(() => {
      withdraw();
    });
    expect(screen.queryByTestId("language-service-setup")).toBeNull();
    expect(screen.queryByTestId("project-info-setup-marker")).toBeNull();
  });
});

describe("ProjectInfoContent with a language server set from the environment", () => {
  it("says why the server did not start and marks the toolbar button", () => {
    const message = "OLEAFLY_TEXLAB points to a file that doesn't exist.";
    const initial = useProjectAnalysisStore.getState().snapshot.languageService;
    render(
      <>
        <ProjectInfoButton surface="source" />
        <ProjectInfoContent snapshot={SNAPSHOT} surface="source" />
      </>,
    );
    expect(screen.queryByTestId("language-service-unavailable")).toBeNull();
    act(() => {
      useProjectAnalysisStore.getState().setLanguageService({
        readiness: "unavailable",
        failure: { name: "LanguageServiceExternalServerError", message, retryable: true },
        reason: { text: message },
      });
    });
    expect(screen.getByTestId("language-service-unavailable")).toHaveTextContent(message);
    expect(screen.getByTestId("project-info-setup-marker")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enIntelligence.languageService.setUp })).toBeNull();
    act(() => {
      useProjectAnalysisStore.getState().setLanguageService(initial);
    });
    expect(screen.queryByTestId("language-service-unavailable")).toBeNull();
  });
});

describe("ProjectInfoContent for a synced folder", () => {
  function synced(service: string | null, projectId = "linked-a") {
    useFilesStore.setState({ projectId: "linked-a", activePath: null });
    useFolderAccessStore.getState().reset(projectId);
    useFolderAccessStore.setState({
      loaded: true,
      status: { read_only: false, synced_with: service as never },
    });
  }

  it("names the sync service in one quiet line", () => {
    synced("icloud_drive");
    render(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);
    expect(screen.getByTestId("project-sync-note")).toHaveTextContent(
      enShell.openedFolder.sync.syncsWith.replace(
        "{{service}}",
        enShell.openedFolder.sync.services.icloud_drive,
      ),
    );
  });

  it("falls back to a general line for other providers", () => {
    synced("cloud_storage");
    render(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);
    expect(screen.getByTestId("project-sync-note")).toHaveTextContent(
      enShell.openedFolder.sync.cloudStorage,
    );
  });

  it("says nothing for a folder that does not sync or belongs to another project", () => {
    synced(null);
    const { rerender } = render(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);
    expect(screen.queryByTestId("project-sync-note")).not.toBeInTheDocument();
    synced("dropbox", "linked-b");
    rerender(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);
    expect(screen.queryByTestId("project-sync-note")).not.toBeInTheDocument();
    useFolderAccessStore.getState().reset(null);
  });
});

const LATEXMK: DocumentEngineDescriptor = { ...LATEX_ENGINE, id: "latexmk", allow_shell_escape: true };
const TRUSTED: ProjectTrust = { trusted: true, source: "library", parent: null, repository: null };
const FOLDER_TRUSTED: ProjectTrust = { ...TRUSTED, source: "folder" };
const UNTRUSTED: ProjectTrust = { trusted: false, source: null, parent: null, repository: null };
const code = enEditor.projectInfo.code;

describe("ProjectInfoContent code settings", () => {
  function codeProject(trust: ProjectTrust, engine: DocumentEngineDescriptor = LATEXMK) {
    useFilesStore.setState({ projectId: "thesis", activePath: null, engine });
    useFolderAccessStore.getState().reset("thesis");
    useFolderAccessStore.setState({ loaded: true, trust });
  }

  function codeSection() {
    render(<ProjectInfoContent snapshot={SNAPSHOT} surface="source" />);
    return screen.getByTestId("project-code-settings");
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useSettingsStore.setState({ spellcheck: false, harper: false });
    mocks.getProjectEngine.mockResolvedValue(LATEXMK);
  });

  afterEach(() => {
    useFilesStore.setState({ projectId: null, engine: LATEX_ENGINE });
    useFolderAccessStore.getState().reset(null);
  });

  it.each([
    [true, false],
    [false, true],
  ])("holds the switch while it saves when running code goes from %s to %s", async (allowed, next) => {
    const user = userEvent.setup();
    codeProject(TRUSTED, { ...LATEXMK, allow_shell_escape: allowed });
    let finish = (_saved: boolean) => {};
    mocks.applyShellEscape.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const section = codeSection();
    expect(section).toHaveTextContent(code.hint);
    const toggle = within(section).getByRole("switch", { name: code.run });
    expect(toggle).toHaveAttribute("aria-checked", String(allowed));
    await user.click(toggle);
    expect(mocks.applyShellEscape).toHaveBeenCalledWith(next, { recompile: next });
    expect(toggle).toBeDisabled();
    await act(async () => finish(true));
    expect(toggle).toBeEnabled();
    expect(within(section).queryByRole("button", { name: code.trust })).toBeNull();
    expect(within(section).queryByRole("button", { name: code.stopTrusting })).toBeNull();
  });

  it("asks to trust a restricted folder before its code can run, then lets it run", async () => {
    const user = userEvent.setup();
    codeProject(UNTRUSTED);
    mocks.trustFolder.mockResolvedValue(FOLDER_TRUSTED);
    const section = codeSection();
    expect(section).toHaveTextContent(code.restrictedHint);
    const toggle = within(section).getByRole("switch", { name: code.run });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(toggle).toBeDisabled();
    await user.click(within(section).getByRole("button", { name: code.trust }));
    expect(mocks.trustFolder).toHaveBeenCalledWith("thesis", "folder");
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(section).toHaveTextContent(code.hint);
    expect(within(section).queryByRole("button", { name: code.trust })).toBeNull();
    expect(within(section).getByRole("button", { name: code.stopTrusting })).toBeInTheDocument();
  });

  it("stops trusting the folder, then shows it restricted with its engine reloaded", async () => {
    const user = userEvent.setup();
    codeProject(FOLDER_TRUSTED);
    mocks.revokeFolderTrust.mockResolvedValue(UNTRUSTED);
    mocks.projectTrustState.mockResolvedValue(UNTRUSTED);
    const section = codeSection();
    await user.click(within(section).getByRole("button", { name: code.stopTrusting }));
    expect(await within(section).findByRole("button", { name: code.trust })).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: code.stopTrusting })).toBeNull();
    expect(within(section).getByRole("switch", { name: code.run })).toBeDisabled();
    expect(mocks.revokeFolderTrust).toHaveBeenCalledWith("thesis");
    await waitFor(() => expect(mocks.getProjectEngine).toHaveBeenCalledWith("thesis"));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("reports a folder it could not stop trusting and still rereads its trust", async () => {
    const user = userEvent.setup();
    const failure = new Error("permission denied");
    codeProject(FOLDER_TRUSTED);
    mocks.revokeFolderTrust.mockRejectedValue(failure);
    mocks.projectTrustState.mockResolvedValue(FOLDER_TRUSTED);
    const section = codeSection();
    await user.click(within(section).getByRole("button", { name: code.stopTrusting }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith("stop trusting the folder", failure));
    await waitFor(() => expect(mocks.getProjectEngine).toHaveBeenCalledWith("thesis"));
    expect(mocks.projectTrustState).toHaveBeenCalledWith("thesis");
    expect(within(section).getByRole("button", { name: code.stopTrusting })).toBeInTheDocument();
  });
});

describe("ProjectInfoButton", () => {
  const OPENER = "Words";
  const NOTE = "Note";

  async function settle() {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }

  function withOpener(extra: React.ReactNode = null) {
    render(
      <>
        <button type="button" data-project-info-opener aria-label={OPENER} />
        {extra}
        <ProjectInfoButton surface="source" />
      </>,
    );
    return screen.getByRole("button", { name: OPENER });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useSettingsStore.setState({ spellcheck: false, harper: false });
    mocks.collectProjectInfo.mockResolvedValue(SNAPSHOT);
  });

  afterEach(async () => {
    act(() => useProjectInfoPanelStore.getState().close());
    await settle();
  });

  it("opens the project info from the toolbar and closes it from the same button", async () => {
    const user = userEvent.setup();
    render(<ProjectInfoButton surface="source" />);
    const trigger = screen.getByRole("button", { name: enEditor.projectInfo.trigger });
    await user.click(trigger);
    expect(useProjectInfoPanelStore.getState().place).toBe("toolbar");
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("main.tex · 3 files")).toBeInTheDocument();
    await user.click(trigger);
    expect(useProjectInfoPanelStore.getState().place).toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("shows the document section with nothing counted when the project can't be read", async () => {
    mocks.collectProjectInfo.mockRejectedValue(new Error("project folder is gone"));
    render(<ProjectInfoButton surface="source" />);
    act(() => useProjectInfoPanelStore.getState().show("toolbar"));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(enEditor.projectInfo.words)).toBeInTheDocument();
    expect(within(dialog).queryByText(enEditor.projectInfo.countingDocument)).toBeNull();
  });

  it("closes its own panel when the toolbar goes away but leaves the status line's open", async () => {
    let finish = (_snapshot: typeof SNAPSHOT) => {};
    mocks.collectProjectInfo.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const first = render(<ProjectInfoButton surface="source" />);
    act(() => useProjectInfoPanelStore.getState().show("toolbar"));
    expect(await screen.findByText(enEditor.projectInfo.countingDocument)).toBeInTheDocument();
    first.unmount();
    expect(useProjectInfoPanelStore.getState().place).toBeNull();
    await act(async () => finish(SNAPSHOT));
    expect(screen.queryByRole("dialog")).toBeNull();

    const second = render(<ProjectInfoButton surface="source" />);
    act(() => useProjectInfoPanelStore.getState().show("status"));
    second.unmount();
    expect(useProjectInfoPanelStore.getState().place).toBe("status");
  });

  it("gives focus back to the status line opener after Escape closes the panel", async () => {
    const user = userEvent.setup();
    const opener = withOpener();
    act(() => useProjectInfoPanelStore.getState().show("toolbar", opener));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useProjectInfoPanelStore.getState().place).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("leaves focus on the field the user moved to when the panel closes", async () => {
    const user = userEvent.setup();
    const opener = withOpener(<input aria-label={NOTE} />);
    act(() => useProjectInfoPanelStore.getState().show("toolbar", opener));
    await screen.findByRole("dialog");
    const note = screen.getByRole("textbox", { name: NOTE });
    await user.click(note);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useProjectInfoPanelStore.getState().place).toBeNull();
    await settle();
    expect(note).toHaveFocus();
    expect(opener).not.toHaveFocus();
  });

  it("stays open while the status line opener is pressed or focused", async () => {
    const opener = withOpener();
    act(() => useProjectInfoPanelStore.getState().show("toolbar"));
    const dialog = await screen.findByRole("dialog");
    await settle();
    fireEvent.pointerDown(opener);
    fireEvent.click(opener);
    act(() => opener.focus());
    expect(dialog).toBeInTheDocument();
    expect(useProjectInfoPanelStore.getState().place).toBe("toolbar");
  });
});
