// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enEditor from "@/i18n/locales/en/editor.json" with { type: "json" };
import enIntelligence from "@/i18n/locales/en/intelligence.json" with { type: "json" };
import { EMPTY_DOCUMENT_STATS } from "@/lib/document-stats";
import { useFilesStore } from "@/store/files";
import { useFolderAccessStore } from "@/store/folder-access";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { useProofreadingStore } from "@/store/proofreading";
import { useSettingsStore } from "@/store/settings";
import { ProjectInfoButton, ProjectInfoContent } from "./ProjectInfo";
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
