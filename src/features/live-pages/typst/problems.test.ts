// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));

import { useFilesStore } from "@/store/files";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { useIndexStore } from "@/store/project-index";
import { typstProblems, watchTypstProblems } from "./problems";

function found(uri: string, ...problems: [severity: string, line: number, message: string][]) {
  const data = problems.map(([severity, line, message]) => ({
    uri,
    severity,
    message,
    range: { start: { line, character: 0 }, end: { line, character: 1 } },
  }));
  useProjectAnalysisStore.setState((state) => ({
    snapshot: { ...state.snapshot, diagnosticsByUri: { ...state.snapshot.diagnosticsByUri, [uri]: { data } } } as never,
  }));
}

beforeEach(() => {
  useProjectAnalysisStore.setState((state) => ({ snapshot: { ...state.snapshot, diagnosticsByUri: {} } }));
  useFilesStore.setState({ files: { "main.typ": { content: "", dirty: false } } } as never);
  useIndexStore.setState({ texts: { "chapters/été 1.typ": "", "100%.typ": "" } } as never);
});

describe("the errors of a live Typst document", () => {
  it("come from the editor, with the project's file and the line people count from 1", () => {
    expect(typstProblems()).toBeNull();
    found("file:///C%3A/work/main.typ", ["error", 2, "unknown variable: x"], ["warning", 4, "no text"]);
    found("file:///work/chapters/%C3%A9t%C3%A9%201.typ", ["error", 0, "expected expression"]);
    expect(typstProblems()).toEqual([
      { severity: "error", path: "main.typ", line: 3, message: "unknown variable: x" },
      { severity: "error", path: "chapters/été 1.typ", line: 1, message: "expected expression" },
    ]);
  });

  it("say nothing when the editor only has warnings", () => {
    found("file:///work/main.typ", ["warning", 0, "unused"]);
    expect(typstProblems()).toBeNull();
  });

  it("keep an error in a package, and in a file whose name has a stray percent sign", () => {
    found("file:///work/100%.typ", ["error", 0, "a"]);
    found("file:///cache/preview/cetz/0.3.4/lib.typ", ["error", 9, "b"]);
    expect(typstProblems()?.map(({ path, message }) => [path, message])).toEqual([
      ["100%.typ", "a"],
      [null, "b"],
    ]);
  });

  it("are looked at again only when the editor's findings changed", () => {
    const changed = vi.fn();
    const stop = watchTypstProblems(changed);
    useProjectAnalysisStore.setState((state) => ({ snapshot: { ...state.snapshot } }));
    expect(changed).not.toHaveBeenCalled();
    found("file:///work/main.typ", ["error", 0, "a"]);
    expect(changed).toHaveBeenCalledOnce();
    stop();
    found("file:///work/main.typ", ["error", 0, "b"]);
    expect(changed).toHaveBeenCalledOnce();
  });
});
