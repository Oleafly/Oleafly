import { describe, expect, it } from "vitest";
import { questionsIn } from "@oleafly/actions";
import { pathFrom, type RunContext, valuesFor } from "./context";

const context: RunContext = {
  projectId: "p",
  projectName: "Thesis",
  mainDoc: "main.tex",
  files: ["main.tex", "chapters/one.tex", "chapters/two.tex", "figures/a b.pdf"],
  folders: { project: "C:/my thesis", build: ".oleafly/build", buildName: "_oleafly_entry" },
  spot: { path: "chapters/one.tex", text: "sel", from: 0, to: 3, line: 4, column: 2, word: "w", visual: false },
};

describe("paths for a step", () => {
  it("are written from the folder the step runs in", () => {
    const project = valuesFor("project", context, {}, []).variables;
    expect([project.MAIN_FILE, project.OPEN_FILE, project.PDF_FILE, project.BUILD_FOLDER]).toEqual(["main.tex", "chapters/one.tex", ".oleafly/build/_oleafly_entry.pdf", ".oleafly/build"]);
    const file = valuesFor("file", context, {}, []);
    expect([file.variables.MAIN_FILE, file.variables.MAIN_NAME, file.variables.OPEN_FILE, file.variables.BUILD_FOLDER]).toEqual(["../main.tex", "../main", "one.tex", "../.oleafly/build"]);
    expect(file.files("chapters/*.tex")).toEqual(["one.tex", "two.tex"]);
    const build = valuesFor("build", context, {}, []).variables;
    expect([build.MAIN_FILE, build.PDF_FILE, build.BUILD_FOLDER]).toEqual(["../../main.tex", "_oleafly_entry.pdf", "."]);
  });

  it("never look like an option of the program", () => {
    const sly = { ...context, mainDoc: "--lua-filter=x.md", files: ["-rf.tex", "figures/-a.pdf"] };
    const { variables, files } = valuesFor("project", sly, {}, []);
    expect([variables.MAIN_FILE, variables.MAIN_NAME, ...files("**")]).toEqual(["./--lua-filter=x.md", "./--lua-filter=x", "./-rf.tex", "figures/-a.pdf"]);
  });

  it("are full paths when the build folder is outside the project", () => {
    const outside = { ...context, folders: { ...context.folders, build: "C:/data/build/p" } };
    expect(valuesFor("build", outside, {}, []).variables.MAIN_FILE).toBe("C:/my thesis/main.tex");
    expect(valuesFor("project", outside, {}, []).variables.PDF_FILE).toBe("C:/data/build/p/_oleafly_entry.pdf");
    expect(pathFrom("", "main.tex", "/x")).toBe("main.tex");
  });

  it("moves an answer that is a file, and no other answer", () => {
    const questions = questionsIn(["\u0024{1@file} \u0024{2:x}"]);
    expect(valuesFor("file", context, { "1": "figures/a b.pdf", "2": "chapters/two.tex" }, questions).answers).toEqual({ "1": "../figures/a b.pdf", "2": "chapters/two.tex" });
  });
});
