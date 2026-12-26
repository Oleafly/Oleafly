// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

const listTemplates = vi.fn(async () => [] as unknown[]);
const notifyError = vi.fn();
const logError = vi.fn();
const finishHomeTourAfterProjectCreation = vi.fn();
let crashOnOpen = false;

vi.mock("@/lib/tauri", () => ({
  listTemplates: () => listTemplates(),
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    update: vi.fn(),
    dismiss: vi.fn(),
  },
  notifyError: (...args: unknown[]) => notifyError(...args),
}));

vi.mock("@/lib/log", () => ({
  logError: (...args: unknown[]) => logError(...args),
}));

vi.mock("@/lib/tours/coordinator", () => ({
  finishHomeTourAfterProjectCreation: (...args: unknown[]) =>
    finishHomeTourAfterProjectCreation(...args),
}));

vi.mock("@/components/library/NewProjectDialog", () => ({
  NewProjectDialog: ({
    open,
    busy,
    allowClose,
    allowEnterSubmit,
    onClose,
    onCreate,
    onProjectOpened,
    onTemplatesChanged,
    initialTemplateId,
    templates,
  }: {
    open: boolean;
    templates?: { id: string }[];
    busy?: boolean;
    allowClose?: boolean;
    allowEnterSubmit?: boolean;
    initialTemplateId?: string | null;
    onClose: () => void;
    onCreate: (name: string, templateId: string, color: string) => void;
    onProjectOpened?: () => void;
    onTemplatesChanged?: () => void;
  }) => {
    if (open && crashOnOpen) throw new Error("dialog broke");
    return open ? (
      <div
        data-testid="new-project-dialog"
        data-busy={String(Boolean(busy))}
        data-allow-close={String(allowClose)}
        data-allow-enter={String(allowEnterSubmit)}
        data-initial-template={initialTemplateId ?? ""}
        data-templates={(templates ?? []).map((template) => template.id).join(",")}
      >
        <button
          type="button"
          data-testid="dialog-create"
          onClick={() => onCreate("  My Paper  ", "article", "indigo")}
        >
          <span>{"create"}</span>
        </button>
        <button
          type="button"
          data-testid="dialog-create-unnamed"
          onClick={() => onCreate("   ", "article", "indigo")}
        >
          <span>{"create-unnamed"}</span>
        </button>
        <button type="button" data-testid="dialog-research-opened" onClick={() => onProjectOpened?.()}>
          <span>{"research opened"}</span>
        </button>
        <button type="button" data-testid="dialog-close" onClick={onClose}>
          <span>{"close"}</span>
        </button>
        <button
          type="button"
          data-testid="dialog-templates-changed"
          onClick={() => onTemplatesChanged?.()}
        >
          <span>{"reload"}</span>
        </button>
      </div>
    ) : null;
  },
}));

import enLibrary from "@/i18n/locales/en/library.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { GlobalNewProject } from "@/components/library/GlobalNewProject";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import { clearTemplateRequest, openTemplateInNewProject, useTemplateRequestStore } from "@/store/template-request";

const createFromTemplate = vi.fn(async () => "proj-1");

beforeEach(() => {
  listTemplates.mockReset();
  listTemplates.mockResolvedValue([{ id: "article", name: "Article" }]);
  notifyError.mockReset();
  logError.mockReset();
  finishHomeTourAfterProjectCreation.mockReset();
  vi.mocked(toast.error).mockClear();
  crashOnOpen = false;
  createFromTemplate.mockReset();
  createFromTemplate.mockResolvedValue("proj-1");
  useFilesStore.setState({ createFromTemplate, projectId: null });
  useSettingsStore.setState({ newProjectOpen: true });
  useTourStore.setState({ activeTourId: null });
  clearTemplateRequest();
});

describe("GlobalNewProject", () => {
  it("closes only the dialog when it crashes, and opens again", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    crashOnOpen = true;
    render(
      <>
        <p data-testid="rest-of-app">{"library"}</p>
        <GlobalNewProject />
      </>,
    );

    await waitFor(() => expect(useSettingsStore.getState().newProjectOpen).toBe(false));
    expect(screen.getByTestId("rest-of-app")).toBeInTheDocument();
    expect(screen.queryByTestId("new-project-dialog")).not.toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(enShell.errorBoundary.surfaceClosed);
    expect(logError).toHaveBeenCalledWith("UI crash", expect.stringContaining("Error: dialog broke"));

    crashOnOpen = false;
    act(() => useSettingsStore.setState({ newProjectOpen: true }));
    expect(screen.getByTestId("new-project-dialog")).toBeInTheDocument();
    errors.mockRestore();
  });

  it("renders nothing while the dialog is closed", () => {
    useSettingsStore.setState({ newProjectOpen: false });
    render(<GlobalNewProject />);
    expect(
      screen.queryByTestId("new-project-dialog"),
    ).not.toBeInTheDocument();
    expect(listTemplates).not.toHaveBeenCalled();
  });

  it("loads templates when it opens", async () => {
    render(<GlobalNewProject />);
    expect(screen.getByTestId("new-project-dialog")).toBeInTheDocument();
    await waitFor(() => expect(listTemplates).toHaveBeenCalledTimes(1));
  });

  it("lists a template pack installed while the chooser was closed the next time it opens", async () => {
    render(<GlobalNewProject />);
    await waitFor(() => expect(screen.getByTestId("new-project-dialog")).toHaveAttribute("data-templates", "article"));
    act(() => useSettingsStore.setState({ newProjectOpen: false }));

    listTemplates.mockResolvedValue([{ id: "article", name: "Article" }, { id: "thesis", name: "Thesis" }]);
    act(() => useSettingsStore.setState({ newProjectOpen: true }));

    await waitFor(() => expect(screen.getByTestId("new-project-dialog")).toHaveAttribute("data-templates", "article,thesis"));
    expect(listTemplates).toHaveBeenCalledTimes(2);
  });

  it("reports a template listing failure", async () => {
    listTemplates.mockRejectedValue(new Error("no catalog"));
    render(<GlobalNewProject />);
    await waitFor(() => expect(logError).toHaveBeenCalledTimes(1));
  });

  it("creates a project from the dialog and closes", async () => {
    render(<GlobalNewProject />);
    await act(async () => {
      screen.getByTestId("dialog-create").click();
    });
    expect(createFromTemplate).toHaveBeenCalledWith(
      "My Paper",
      "article",
      "indigo",
    );
    await waitFor(() =>
      expect(useSettingsStore.getState().newProjectOpen).toBe(false),
    );
    expect(finishHomeTourAfterProjectCreation).toHaveBeenCalledTimes(1);
  });

  it("names an unnamed project", async () => {
    render(<GlobalNewProject />);
    await act(async () => {
      screen.getByTestId("dialog-create-unnamed").click();
    });
    expect(createFromTemplate).toHaveBeenCalledWith(
      enLibrary.newProject.untitled,
      "article",
      "indigo",
    );
  });

  it("reports a creation failure and closes", async () => {
    createFromTemplate.mockRejectedValue(new Error("disk full"));
    render(<GlobalNewProject />);
    await act(async () => {
      screen.getByTestId("dialog-create").click();
    });
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1));
    expect(useSettingsStore.getState().newProjectOpen).toBe(false);
  });

  it("closes from the dialog", () => {
    render(<GlobalNewProject />);
    screen.getByTestId("dialog-close").click();
    expect(useSettingsStore.getState().newProjectOpen).toBe(false);
  });

  it("holds the dialog open while the home tour runs", () => {
    useTourStore.setState({ activeTourId: "home" });
    render(<GlobalNewProject />);
    const dialog = screen.getByTestId("new-project-dialog");
    expect(dialog).toHaveAttribute("data-allow-close", "false");
    expect(dialog).toHaveAttribute("data-allow-enter", "false");
    dialog.querySelector<HTMLButtonElement>('[data-testid="dialog-close"]')?.click();
    expect(useSettingsStore.getState().newProjectOpen).toBe(true);
  });

  it("closes once a research project has opened, even mid home tour, so New project opens again", () => {
    useTourStore.setState({ activeTourId: "home" });
    render(<GlobalNewProject />);
    act(() => {
      screen.getByTestId("dialog-research-opened").click();
    });
    expect(useSettingsStore.getState().newProjectOpen).toBe(false);
    expect(finishHomeTourAfterProjectCreation).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("new-project-dialog")).not.toBeInTheDocument();

    act(() => useSettingsStore.getState().setNewProjectOpen(true));
    expect(screen.getByTestId("new-project-dialog")).toBeInTheDocument();
  });

  it("opens a template installed from a pack with a fresh template list", async () => {
    useSettingsStore.setState({ newProjectOpen: false });
    render(<GlobalNewProject />);
    expect(listTemplates).not.toHaveBeenCalled();

    act(() => {
      openTemplateInNewProject("tpl-1");
    });
    const dialog = screen.getByTestId("new-project-dialog");
    expect(dialog).toHaveAttribute("data-initial-template", "tpl-1");
    await waitFor(() => expect(listTemplates).toHaveBeenCalledTimes(2));

    act(() => {
      screen.getByTestId("dialog-close").click();
    });
    expect(useTemplateRequestStore.getState().requestedTemplateId).toBeNull();
  });

  it("logs a failed template reload for a requested template", async () => {
    useSettingsStore.setState({ newProjectOpen: false });
    listTemplates.mockRejectedValue(new Error("no catalog"));
    render(<GlobalNewProject />);
    act(() => {
      openTemplateInNewProject("tpl-2");
    });
    await waitFor(() => expect(logError).toHaveBeenCalledTimes(2));
  });

  it("reloads templates on request", async () => {
    render(<GlobalNewProject />);
    await waitFor(() => expect(listTemplates).toHaveBeenCalledTimes(1));
    await act(async () => {
      screen.getByTestId("dialog-templates-changed").click();
    });
    expect(listTemplates).toHaveBeenCalledTimes(2);
  });

  it("chains the workspace tour once the project toolbar appears", async () => {
    const start = vi.fn(() => true);
    useTourStore.setState({ activeTourId: null, start });
    render(<GlobalNewProject />);
    createFromTemplate.mockImplementation(async () => {
      useFilesStore.setState({ projectId: "proj-1" });
      const toolbar = document.createElement("div");
      toolbar.dataset.tour = "project-toolbar";
      toolbar.getClientRects = () => [{}] as unknown as DOMRectList;
      document.body.append(toolbar);
      return "proj-1";
    });
    await act(async () => {
      screen.getByTestId("dialog-create").click();
    });
    await waitFor(() => expect(start).toHaveBeenCalledWith("workspace"));
  });

  it("does not start the workspace tour twice when it is already running", async () => {
    const start = vi.fn(() => true);
    render(<GlobalNewProject />);
    createFromTemplate.mockImplementation(async () => {
      useTourStore.setState({ activeTourId: "workspace", start });
      return "proj-1";
    });

    await act(async () => {
      screen.getByTestId("dialog-create").click();
    });

    expect(start).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().newProjectOpen).toBe(false);
  });

  it("logs templates it cannot reload", async () => {
    render(<GlobalNewProject />);
    await waitFor(() => expect(listTemplates).toHaveBeenCalledTimes(1));
    listTemplates.mockRejectedValueOnce(new Error("catalog unreadable"));

    await act(async () => {
      screen.getByTestId("dialog-templates-changed").click();
    });

    await waitFor(() => expect(logError).toHaveBeenCalledWith("load templates", expect.any(Error)));
  });
});

