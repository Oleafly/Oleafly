import { JSDOM } from "jsdom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ResearchDocumentEngine,
  ResearchProjectPreview,
  ResearchProjectRequest,
} from "@/lib/research-workspace";
import enResearchTools from "@/i18n/locales/en/researchTools.json" with { type: "json" };

let ResearchProjectSetup: typeof import("./ResearchProjectSetup").ResearchProjectSetup;
let act: typeof import("@testing-library/react").act;
let cleanup: typeof import("@testing-library/react").cleanup;
let fireEvent: typeof import("@testing-library/react").fireEvent;
let render: typeof import("@testing-library/react").render;
let waitFor: typeof import("@testing-library/react").waitFor;
let within: typeof import("@testing-library/react").within;
let userEvent: typeof import("@testing-library/user-event").default;

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));

beforeAll(async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://oleafly.test",
  });
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("navigator", dom.window.navigator);
  vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
  vi.stubGlobal("HTMLInputElement", dom.window.HTMLInputElement);
  vi.stubGlobal("HTMLFormElement", dom.window.HTMLFormElement);
  vi.stubGlobal("HTMLSelectElement", dom.window.HTMLSelectElement);
  vi.stubGlobal("Element", dom.window.Element);
  vi.stubGlobal("DocumentFragment", dom.window.DocumentFragment);
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("NodeFilter", dom.window.NodeFilter);
  vi.stubGlobal("Event", dom.window.Event);
  vi.stubGlobal("CustomEvent", dom.window.CustomEvent);
  vi.stubGlobal("MutationObserver", dom.window.MutationObserver);
  vi.stubGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  dom.window.HTMLElement.prototype.scrollIntoView = vi.fn();
  Object.defineProperties(dom.window.HTMLElement.prototype, {
    attachEvent: { configurable: true, value: () => {} },
    detachEvent: { configurable: true, value: () => {} },
  });
  ({ act, cleanup, fireEvent, render, waitFor, within } = await import("@testing-library/react"));
  ({ default: userEvent } = await import("@testing-library/user-event"));
  ({ ResearchProjectSetup } = await import("./ResearchProjectSetup"));
});

afterEach(() => cleanup());
beforeEach(() => {
  native.invoke.mockReset();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const MAIN_EXTENSIONS: Record<ResearchDocumentEngine, string> = {
  latex: "tex",
  typst: "typ",
  markdown: "md",
  quarto: "qmd",
  calepin: "typ",
};

function preview(request: ResearchProjectRequest): ResearchProjectPreview {
  const mainDocument = `main.${MAIN_EXTENSIONS[request.engine]}`;
  return {
    ...request,
    mainDocument,
    initialTask: `Plan ${request.name} as ${request.starter} in ${request.engine}`,
    files: [{ path: mainDocument, kind: "file", content: `Document for ${request.name}: ${request.starter}` }],
  };
}

function page() {
  return within(document.body);
}

async function fill(label: string, value: string) {
  const user = userEvent.setup({ document });
  const input = page().getByLabelText(label);
  await user.clear(input);
  await user.type(input, value);
}

function props() {
  return {
    open: true,
    onClose: vi.fn(),
    onCreated: vi.fn(async () => {}),
    ensureInitialTask: vi.fn(async () => {}),
  };
}

function select(label: string, option: string) {
  fireEvent.keyDown(page().getByLabelText(label), { key: "ArrowDown" });
  fireEvent.click(page().getByRole("option", { name: option }));
}

describe("ResearchProjectSetup preview admission", () => {
  it("keeps the last structure on screen while the next is built and creates the exact latest request", async () => {
    const pending: { request: ResearchProjectRequest; result: ReturnType<typeof deferred<ResearchProjectPreview>> }[] = [];
    const creation = deferred<string>();
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") {
        const result = deferred<ResearchProjectPreview>();
        pending.push({ request: args.request, result });
        return result.promise;
      }
      if (command === "create_research_project") return creation.promise;
      throw new Error(`Unexpected command: ${command}`);
    });
    const settle = async (request: ResearchProjectRequest) => {
      const entry = [...pending].reverse().find((candidate) => JSON.stringify(candidate.request) === JSON.stringify(request));
      if (!entry) throw new Error(`no preview was asked for ${JSON.stringify(request)}`);
      await act(async () => entry.result.resolve(preview(entry.request)));
    };
    const skeleton = () => document.querySelector(".animate-pulse");
    const create = () => page().getByRole("button", { name: enResearchTools.setup.create });
    const input = props();
    render(<ResearchProjectSetup {...input} />);
    const sample = enResearchTools.setup.namePlaceholder;
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(skeleton()).not.toBeNull();
    await settle({ name: sample, engine: "latex", starter: "article" });
    expect(page().getByText(`Document for ${sample}: article`)).toBeInTheDocument();
    expect(create()).toBeDisabled();

    await fill(enResearchTools.setup.nameLabel, "Study");
    expect(skeleton()).toBeNull();
    expect(page().getByText(`Document for ${sample}: article`)).toBeInTheDocument();
    expect(page().getByText(enResearchTools.setup.mainDocument.replace("{{path}}", "main.tex"))).toBeInTheDocument();
    expect(create()).toBeEnabled();
    await settle({ name: "Study", engine: "latex", starter: "article" });
    expect(page().getByText("Document for Study: article")).toBeInTheDocument();

    select(enResearchTools.setup.engineLabel, "Typst");
    expect(skeleton()).toBeNull();
    expect(page().getByText("Document for Study: article")).toBeInTheDocument();
    select(enResearchTools.setup.starterLabel, enResearchTools.setup.starter.reproducibleAnalysis.label);
    await fill(enResearchTools.setup.nameLabel, "Revised study");
    expect(create()).toBeEnabled();
    fireEvent.click(create());
    expect(native.invoke).not.toHaveBeenCalledWith("create_research_project", expect.anything());
    const request = { name: "Revised study", engine: "typst", starter: "reproducible_analysis" } as const;
    await settle(request);
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("create_research_project", { request }));
    expect(page().getByText("Document for Revised study: reproducible_analysis")).toBeInTheDocument();
    expect(page().getByLabelText(enResearchTools.setup.nameLabel)).toBeDisabled();
    expect(page().getByLabelText(enResearchTools.setup.engineLabel)).toBeDisabled();
    expect(page().getByLabelText(enResearchTools.setup.starterLabel)).toBeDisabled();
    await act(async () => creation.resolve("new-project"));
    expect(input.ensureInitialTask).toHaveBeenCalledExactlyOnceWith({
      projectId: "new-project",
      title: enResearchTools.setup.starter.reproducibleAnalysis.task,
      prompt: "Plan Revised study as reproducible_analysis in typst",
      starter: "reproducible_analysis",
    });
    expect(input.onCreated).toHaveBeenCalledExactlyOnceWith("new-project");
    expect(input.onClose).toHaveBeenCalledOnce();
  }, 15_000);

  it.each([
    ["Quarto", "quarto"],
    ["Calepin", "calepin"],
  ] as const)("creates a %s project when that engine is chosen", async (label, engine) => {
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") return Promise.resolve(preview(args.request));
      if (command === "create_research_project") return Promise.resolve("notebook-project");
      throw new Error(`Unexpected command: ${command}`);
    });
    const input = props();
    render(<ResearchProjectSetup {...input} />);
    fireEvent.keyDown(page().getByLabelText(enResearchTools.setup.engineLabel), { key: "ArrowDown" });
    expect(page().getAllByRole("option").map((option) => option.textContent)).toEqual([
      "LaTeX",
      "Typst",
      "Markdown",
      "Quarto",
      "Calepin",
    ]);
    fireEvent.click(page().getByRole("option", { name: label }));
    await fill(enResearchTools.setup.nameLabel, "Study");
    expect(
      await page().findByText(enResearchTools.setup.mainDocument.replace("{{path}}", `main.${MAIN_EXTENSIONS[engine]}`)),
    ).toBeInTheDocument();
    expect(page().getByText("Document for Study: article")).toBeInTheDocument();

    fireEvent.click(page().getByRole("button", { name: enResearchTools.setup.create }));

    await waitFor(() => expect(input.onCreated).toHaveBeenCalledExactlyOnceWith("notebook-project"));
    expect(native.invoke).toHaveBeenCalledWith("create_research_project", {
      request: { name: "Study", engine, starter: "article" },
    });
  });

  it("says why a name is refused, keeps the structure on screen and does not create", async () => {
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") {
        if (args.request.name === "Invalid name") return Promise.reject(new Error("Invalid project name"));
        return Promise.resolve(preview(args.request));
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<ResearchProjectSetup {...props()} />);
    await fill(enResearchTools.setup.nameLabel, "Valid name");
    await waitFor(() => expect(page().getByText("Document for Valid name: article")).toBeInTheDocument());

    await fill(enResearchTools.setup.nameLabel, "Invalid name");
    await waitFor(() => expect(page().getByRole("alert")).toHaveTextContent("Invalid project name"));
    expect(page().getByRole("button", { name: enResearchTools.setup.create })).toBeDisabled();
    expect(page().getByRole("list", { name: enResearchTools.setup.previewFiles })).toBeInTheDocument();
    fireEvent.click(page().getByRole("button", { name: enResearchTools.setup.create }));
    expect(native.invoke).not.toHaveBeenCalledWith("create_research_project", expect.anything());

    await fill(enResearchTools.setup.nameLabel, "Fixed name");
    await waitFor(() => expect(page().queryByRole("alert")).not.toBeInTheDocument());
    expect(page().getByRole("button", { name: enResearchTools.setup.create })).toBeEnabled();
  });

  it("retries a failed starter task against the already created project and its original preview", async () => {
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") return Promise.resolve(preview(args.request));
      if (command === "create_research_project") return Promise.resolve("existing-project");
      throw new Error(`Unexpected command: ${command}`);
    });
    const input = props();
    input.ensureInitialTask.mockRejectedValueOnce(new Error("Task save failed"));
    render(<ResearchProjectSetup {...input} />);
    await fill(enResearchTools.setup.nameLabel, "Study");
    await waitFor(() => expect(page().getByRole("button", { name: enResearchTools.setup.create })).toBeEnabled());
    fireEvent.click(page().getByRole("button", { name: enResearchTools.setup.create }));
    await waitFor(() => expect(page().getByRole("alert")).toHaveTextContent("Task save failed"));

    expect(page().getByLabelText(enResearchTools.setup.nameLabel)).toBeDisabled();
    expect(page().getByLabelText(enResearchTools.setup.engineLabel)).toBeDisabled();
    expect(page().getByLabelText(enResearchTools.setup.starterLabel)).toBeDisabled();
    fireEvent.click(page().getByRole("button", { name: enResearchTools.setup.retry }));
    await waitFor(() => expect(input.onClose).toHaveBeenCalledOnce());
    expect(native.invoke.mock.calls.filter(([command]) => command === "create_research_project")).toEqual([
      ["create_research_project", { request: { name: "Study", engine: "latex", starter: "article" } }],
    ]);
    expect(input.ensureInitialTask.mock.calls).toEqual([
      [{ projectId: "existing-project", title: enResearchTools.setup.starter.article.task, prompt: "Plan Study as article in latex", starter: "article" }],
      [{ projectId: "existing-project", title: enResearchTools.setup.starter.article.task, prompt: "Plan Study as article in latex", starter: "article" }],
    ]);
  });

  it("explains a project whose first task and opening both failed", async () => {
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") return Promise.resolve(preview(args.request));
      if (command === "create_research_project") return Promise.resolve("half-project");
      throw new Error(`Unexpected command: ${command}`);
    });
    const input = props();
    input.ensureInitialTask.mockRejectedValueOnce(new Error("task store locked"));
    input.onCreated.mockRejectedValueOnce(new Error("project busy"));
    render(<ResearchProjectSetup {...input} />);
    await fill(enResearchTools.setup.nameLabel, "Study");
    await waitFor(() => expect(page().getByRole("button", { name: enResearchTools.setup.create })).toBeEnabled());

    fireEvent.click(page().getByRole("button", { name: enResearchTools.setup.create }));

    const alert = await page().findByRole("alert");
    expect(alert).toHaveTextContent("task store locked");
    expect(alert).toHaveTextContent("project busy");
    expect(alert).toHaveTextContent(/couldn't save its first task or open the project/);
    expect(input.onClose).not.toHaveBeenCalled();
  });

  it("asks to retry opening a project that is otherwise ready", async () => {
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") return Promise.resolve(preview(args.request));
      if (command === "create_research_project") return Promise.resolve("ready-project");
      throw new Error(`Unexpected command: ${command}`);
    });
    const input = props();
    input.onCreated.mockRejectedValueOnce(new Error("window closed"));
    render(<ResearchProjectSetup {...input} />);
    await fill(enResearchTools.setup.nameLabel, "Study");
    await waitFor(() => expect(page().getByRole("button", { name: enResearchTools.setup.create })).toBeEnabled());

    fireEvent.click(page().getByRole("button", { name: enResearchTools.setup.create }));

    expect(await page().findByRole("alert")).toHaveTextContent(
      enResearchTools.setup.errorOpen.replace("{{detail}}", "window closed"),
    );
  });

  it("shows why the project itself could not be created", async () => {
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") return Promise.resolve(preview(args.request));
      if (command === "create_research_project") return Promise.reject(new Error("name taken"));
      throw new Error(`Unexpected command: ${command}`);
    });
    const input = props();
    render(<ResearchProjectSetup {...input} />);
    await fill(enResearchTools.setup.nameLabel, "Study");
    await waitFor(() => expect(page().getByRole("button", { name: enResearchTools.setup.create })).toBeEnabled());

    fireEvent.click(page().getByRole("button", { name: enResearchTools.setup.create }));

    expect(await page().findByRole("alert")).toHaveTextContent(/^name taken$/);
    expect(page().getByRole("button", { name: enResearchTools.setup.create })).toBeEnabled();
    expect(input.ensureInitialTask).not.toHaveBeenCalled();
  });

  it("browses the previewed files and describes each starter", async () => {
    native.invoke.mockImplementation((command: string, args: { request: ResearchProjectRequest }) => {
      if (command === "preview_research_project") {
        const base = preview(args.request);
        return Promise.resolve({
          ...base,
          files: [
            ...base.files,
            { path: "chapters", kind: "directory", content: "" },
            { path: "chapters/intro.tex", kind: "file", content: "Introduction text" },
            { path: "README", kind: "file", content: "Plain readme" },
          ],
        });
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<ResearchProjectSetup {...props()} />);
    const sampleFiles = await page().findByRole("list", { name: enResearchTools.setup.previewFiles });
    expect(within(sampleFiles).getByRole("button", { name: "intro.tex" })).toBeInTheDocument();
    fireEvent.click(within(sampleFiles).getByRole("button", { name: "README" }));
    select(enResearchTools.setup.starterLabel, enResearchTools.setup.starter.thesis.label);
    expect(page().getByText(enResearchTools.setup.starter.thesis.description)).toBeInTheDocument();
    select(enResearchTools.setup.starterLabel, enResearchTools.setup.starter.literatureReview.label);
    expect(page().getByText(enResearchTools.setup.starter.literatureReview.description)).toBeInTheDocument();
    await fill(enResearchTools.setup.nameLabel, "Review");

    await waitFor(() =>
      expect(native.invoke).toHaveBeenCalledWith("preview_research_project", {
        request: expect.objectContaining({ name: "Review", starter: "literature_review" }),
      }),
    );
    const files = page().getByRole("list", { name: enResearchTools.setup.previewFiles });
    await waitFor(() => expect(within(files).getByRole("button", { name: "README" })).toHaveAttribute("aria-pressed", "true"));
    expect(within(files).getByText("chapters")).toBeInTheDocument();
    expect(within(files).queryByRole("button", { name: "chapters" })).not.toBeInTheDocument();
    fireEvent.click(within(files).getByRole("button", { name: "intro.tex" }));
    expect(within(files).getByRole("button", { name: "intro.tex" })).toHaveAttribute("aria-pressed", "true");
    expect(page().getByText("Introduction text")).toBeInTheDocument();
    fireEvent.click(within(files).getByRole("button", { name: "README" }));
    expect(page().getByText("Plain readme")).toBeInTheDocument();
  });

  it("closes on Escape while nothing is being created", async () => {
    native.invoke.mockImplementation(() => Promise.resolve(undefined));
    const input = props();
    render(<ResearchProjectSetup {...input} />);

    fireEvent.keyDown(page().getByRole("dialog"), { key: "Escape" });

    expect(input.onClose).toHaveBeenCalledOnce();
  });
});
