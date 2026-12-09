// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { UNKNOWN_ENGINE } from "@/lib/document-engine";
import type { FileEntry } from "@/lib/tauri";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useFilesStore } from "@/store/files";
import {
  AssistantScopeProvider,
  useProvidedAssistantScope,
  useWorkspaceAssistantScope,
  WORKSPACE_ASSISTANT_SCOPE,
} from "./assistant-scope";
import { workspaceSessionMemory } from "./scope-model-memory";

const initialFiles = useFilesStore.getState();
const initialRuntime = useAssistantRuntimeStore.getState();

function entry(path: string): FileEntry {
  return { path, is_dir: false };
}

afterEach(() => {
  useFilesStore.setState(initialFiles, true);
  useAssistantRuntimeStore.setState(initialRuntime, true);
});

describe("the workspace assistant scope", () => {
  it("remembers the picked model for the session through the workspace memory", () => {
    const { result, rerender } = renderHook(() => useWorkspaceAssistantScope());

    expect(result.current.modelMemory).toBe(workspaceSessionMemory);
    expect(result.current.kind).toBe("workspace");
    expect(result.current.key).toBe(WORKSPACE_ASSISTANT_SCOPE);
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it("follows the open project, and its readers see the files as they are when a turn asks", () => {
    const tree = [entry("main.tex")];
    useFilesStore.setState({ projectId: "paper", projectName: "Paper", tree });
    const { result } = renderHook(() => useWorkspaceAssistantScope());
    const scope = result.current;
    expect([scope.projectId, scope.projectName, scope.tree]).toEqual(["paper", "Paper", tree]);

    const later = [entry("main.tex"), entry("refs.bib")];
    act(() =>
      useFilesStore.setState({
        projectId: "thesis",
        tree: later,
        files: { "refs.bib": { content: "@book{key}", dirty: true } },
      }),
    );

    expect(result.current).not.toBe(scope);
    expect(scope.currentProjectId()).toBe("thesis");
    expect(scope.currentTree()).toBe(later);
    expect(scope.cachedContent("refs.bib")).toBe("@book{key}");
    expect(scope.cachedContent("main.tex")).toBeUndefined();
  });

  it("names the main file the project picked, else the engine's, else main.tex", () => {
    const { result } = renderHook(() => useWorkspaceAssistantScope());

    act(() => useFilesStore.setState({ mainDoc: "thesis.tex", engine: { ...UNKNOWN_ENGINE, main_document: "main.typ" } }));
    expect(result.current.mainDoc()).toBe("thesis.tex");
    act(() => useFilesStore.setState({ mainDoc: "" }));
    expect(result.current.mainDoc()).toBe("main.typ");
    act(() => useFilesStore.setState({ engine: UNKNOWN_ENGINE }));
    expect(result.current.mainDoc()).toBe("main.tex");
  });

  it("is handed to the components below a provider, and to nothing outside one", () => {
    const { result: workspace } = renderHook(() => useWorkspaceAssistantScope());
    const scope = { ...workspace.current, key: "note:draft", kind: "note" as const };
    const wrapper = ({ children }: { children: ReactNode }) => createElement(AssistantScopeProvider, { value: scope, children });

    expect(renderHook(() => useProvidedAssistantScope(), { wrapper }).result.current).toBe(scope);
    expect(renderHook(() => useProvidedAssistantScope()).result.current).toBeNull();
  });

  it("switches the workspace assistant between the built-in agent and an outside one", () => {
    const { result } = renderHook(() => useWorkspaceAssistantScope());

    act(() => result.current.setRuntime("acp"));
    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");
    act(() => result.current.setRuntime("built-in"));
    expect(useAssistantRuntimeStore.getState().runtime).toBe("built-in");
  });
});
