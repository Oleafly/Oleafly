// @vitest-environment jsdom
import type { EditorHost } from "@oleafly/editor/CodeMirrorEditor";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireEditorMutationLease } from "@/lib/editor-mutation-lease";
import { useFilesStore } from "@/store/files";
import { useVisualModeStore } from "@/store/visual-mode";
import { PassiveFileEditor } from "./PassiveFileEditor";

const seen = vi.hoisted(() => ({ host: null as EditorHost | null, passive: false }));

vi.mock("@oleafly/editor/CodeMirrorEditor", () => ({
  CodeMirrorEditor: (
    props: Readonly<{ passive?: boolean; host: EditorHost; extraExtensionsForPath: (path: string | null) => unknown[] }>,
  ) => {
    seen.host = props.host;
    seen.passive = props.passive === true;
    const path = props.host.useActivePath();
    const version = props.host.useDocVersion();
    const visual = props.host.useVisualMode?.() ? "visual" : "code";
    return <output data-testid="probe">{`${path} v${version} ${visual} ${props.extraExtensionsForPath(path).length}`}</output>;
  },
}));

vi.mock("../CodeMirrorEditor", () => ({
  EDITOR_HOST: {
    useActivePath: () => "elsewhere.tex",
    getActivePath: () => "elsewhere.tex",
    useDocVersion: () => 99,
    saveActive: () => {},
    useEditLocked: () => true,
    registerMutationOwner: () => () => {},
  },
}));

const files = useFilesStore.getState();
const modes = useVisualModeStore.getState();
const cache = { get: () => undefined, set: () => {} } as never;

function edit(content: string) {
  act(() => useFilesStore.setState({ files: { "notes.tex": { content, dirty: true } } }));
}

afterEach(() => {
  cleanup();
  useFilesStore.setState(files, true);
  useVisualModeStore.setState(modes, true);
  seen.host = null;
});

describe("PassiveFileEditor", () => {
  it("shows its own file, not the active one, and leaves saving and locking to the active editor", () => {
    edit("a");
    const { container } = render(<PassiveFileEditor path="notes.tex" cache={cache} />);
    expect(screen.getByTestId("probe").textContent).toBe("notes.tex v0 code 1");
    expect(container.querySelector('[data-passive-editor="notes.tex"]')).not.toBeNull();
    expect(seen.passive).toBe(true);
    expect(seen.host?.getActivePath()).toBe("notes.tex");
    expect(seen.host?.saveActive).toBeUndefined();
    expect(seen.host?.useEditLocked).toBeUndefined();
    expect(seen.host?.registerMutationOwner).toBeUndefined();
  });

  it("counts a new version when its file's text or the document version changes", () => {
    edit("a");
    render(<PassiveFileEditor path="notes.tex" cache={cache} />);
    edit("b");
    expect(screen.getByTestId("probe").textContent).toBe("notes.tex v1 code 1");
    act(() => useFilesStore.setState({ docVersion: useFilesStore.getState().docVersion + 1 }));
    expect(screen.getByTestId("probe").textContent).toBe("notes.tex v2 code 1");
    act(() => useFilesStore.setState({ activePath: "other.tex" }));
    expect(screen.getByTestId("probe").textContent).toBe("notes.tex v2 code 1");
  });

  it("follows the visual mode chosen for its own file", () => {
    render(<PassiveFileEditor path="notes.tex" cache={cache} />);
    act(() => useVisualModeStore.getState().setMode("notes.tex", "visual"));
    expect(screen.getByTestId("probe").textContent).toBe("notes.tex v0 visual 1");
  });

  it("is locked while a project update holds its project", () => {
    useFilesStore.setState({ projectId: "p1" });
    render(<PassiveFileEditor path="notes.tex" cache={cache} />);
    expect(seen.host?.isEditLocked?.()).toBe(false);
    const lease = acquireEditorMutationLease("p1");
    try {
      expect(seen.host?.isEditLocked?.()).toBe(true);
    } finally {
      lease.release();
    }
    expect(seen.host?.isEditLocked?.()).toBe(false);
  });
});
