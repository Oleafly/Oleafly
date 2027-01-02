// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { GeneratedTemplate } from "@/features/template-generate";
import type { TemplateChatProps } from "@/components/library/template-chat/TemplateChat";

interface Compiled {
  png: string | null;
  log: string;
}

const chat = vi.hoisted(() => ({ props: null as TemplateChatProps | null, sessions: [] as string[] }));
const compileGeneratedTemplate = vi.fn<(template: GeneratedTemplate) => Promise<Compiled>>();
const saveGeneratedTemplate = vi.fn<(template: GeneratedTemplate, png: string | null) => Promise<string>>();
const deleteGeneratedTemplate = vi.fn<(id: string) => Promise<void>>();
const notifyError = vi.fn();
const logError = vi.fn<(scope: string, error: unknown) => Promise<void>>(async () => {});
const cancelIsolatedCompile = vi.fn(async () => true);

vi.mock("@/lib/tauri", () => ({ cancelIsolatedCompile: () => cancelIsolatedCompile() }));
vi.mock("@/lib/log", () => ({ logError: (scope: string, error: unknown) => logError(scope, error) }));
vi.mock("@/lib/toast", () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }));
vi.mock("@/features/template-generate", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  compileGeneratedTemplate: (template: GeneratedTemplate) => compileGeneratedTemplate(template),
  saveGeneratedTemplate: (template: GeneratedTemplate, png: string | null) => saveGeneratedTemplate(template, png),
  deleteGeneratedTemplate: (id: string) => deleteGeneratedTemplate(id),
}));
vi.mock("@/components/library/template-chat/TemplateChat", async () => {
  const { useComposerDrafts } = await import("@/store/composer-drafts");
  const { templateDraftId } = await import("@/components/library/template-chat/template-session");
  return {
    TemplateChat: (props: TemplateChatProps) => {
      chat.props = props;
      if (chat.sessions.at(-1) !== props.session) chat.sessions.push(props.session);
      const text = useComposerDrafts((state) => state.drafts[templateDraftId(props.session)]?.text ?? "");
      return <output data-testid="fake-chat">{text}</output>;
    },
  };
});

import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enLibrary from "@/i18n/locales/en/library.json" with { type: "json" };
import { TemplateGenerateModal } from "@/components/library/TemplateGenerateModal";
import { templateDraftId } from "@/components/library/template-chat/template-session";
import { confirmWord } from "@/lib/test-utils";
import { useComposerDrafts } from "@/store/composer-drafts";
import type { DraftedTemplate, TemplateKind } from "@/features/template-generate";

const lib = enLibrary.generate;
const closing = lib.closing;
const choices = lib.details.choices;
const PNG = "data:image/png;base64,preview";
const LOG = "main.typ:3:1: error: unknown variable";
const PAPER_REQUEST =
  "Make a template for this kind of document: Paper. Pick the format that suits it best. Columns: One. Include: Abstract, References.";
const DRAFT: DraftedTemplate = { name: "Workshop Paper", engine: "typst", source: "= Workshop", description: "A short paper" };

const onClose = vi.fn();
const onSaved = vi.fn();

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function renderModal(open = true) {
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(<TemplateGenerateModal open={open} onClose={onClose} onSaved={onSaved} />);
  });
  return view as ReturnType<typeof render>;
}

function props(): TemplateChatProps {
  if (!chat.props) throw new Error("the chat is not shown");
  return chat.props;
}

function closeButton() {
  return within(screen.getByTestId("template-generate-modal")).getAllByRole("button", { name: enCommon.actions.close })[0];
}

function currentStep(): string | undefined {
  const steps = screen.getByRole("list", { name: lib.steps.label });
  return steps.querySelector<HTMLElement>('[aria-current="step"]')?.dataset.step;
}

function stepButton(label: string) {
  return within(screen.getByRole("list", { name: lib.steps.label })).getByRole("button", { name: label });
}

function radio(group: string, name: string) {
  return within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name });
}

function request(): HTMLElement {
  return screen.getByTestId("template-generate-request");
}

async function toDetails(kind: TemplateKind = "paper") {
  await renderModal();
  fireEvent.click(screen.getByTestId(`template-generate-kind-${kind}`));
  fireEvent.click(screen.getByTestId("template-generate-next"));
}

async function toReview(kind: TemplateKind = "paper") {
  await toDetails(kind);
  fireEvent.click(screen.getByTestId("template-generate-review"));
  await screen.findByTestId("fake-chat");
}

function status(next: Partial<{ started: boolean; working: boolean; canSend: boolean }>) {
  act(() => props().onStatus({ started: false, working: false, canSend: true, ...next }));
}

async function started() {
  await toReview();
  status({ started: true });
}

async function draft(compiled: Compiled, overrides: Partial<DraftedTemplate> = {}) {
  compileGeneratedTemplate.mockResolvedValueOnce(compiled);
  let outcome: Awaited<ReturnType<TemplateChatProps["host"]["submit"]>> = null;
  await act(async () => {
    outcome = await props().host.submit({ ...DRAFT, ...overrides });
  });
  return outcome;
}

function confirmStartOver() {
  const question = screen.getByRole("alertdialog", { name: lib.startOver.title });
  fireEvent.click(within(question).getByRole("button", { name: lib.startOver.confirm }));
}

function savedButton() {
  return screen.findByRole("button", { name: new RegExp(lib.saved) });
}

beforeEach(() => {
  chat.props = null;
  chat.sessions = [];
  compileGeneratedTemplate.mockReset();
  saveGeneratedTemplate.mockReset().mockResolvedValue("workshop-paper");
  deleteGeneratedTemplate.mockReset().mockResolvedValue(undefined);
  notifyError.mockReset();
  logError.mockClear();
  cancelIsolatedCompile.mockClear();
  onClose.mockReset();
  onSaved.mockReset();
  useComposerDrafts.setState({ drafts: {} });
});

describe("TemplateGenerateModal steps", () => {
  it("renders nothing while closed", async () => {
    const { container } = await renderModal(false);
    expect(container).toBeEmptyDOMElement();
  });

  it("starts on What with the eight kinds, and moves on with Next or a double click", async () => {
    await renderModal();
    expect(currentStep()).toBe("kind");
    expect(within(screen.getByTestId("template-generate-kinds")).getAllByRole("button")).toHaveLength(8);
    expect(screen.getByRole("heading", { name: lib.title })).toBeInTheDocument();
    expect(screen.getByText(lib.hint).closest("p")?.querySelector("svg[aria-hidden]")).not.toBeNull();
    fireEvent.click(screen.getByTestId("template-generate-kind-cv"));
    fireEvent.doubleClick(screen.getByTestId("template-generate-kind-cv"));
    expect(currentStep()).toBe("details");
    expect(screen.getByRole("radiogroup", { name: lib.details.groups.length })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.back }));
    expect(currentStep()).toBe("kind");
  });

  it("builds the request from the choices and tints the parts that came from a choice", async () => {
    await toDetails();
    expect(request()).toHaveTextContent(PAPER_REQUEST);
    fireEvent.click(radio(lib.details.format, "LaTeX"));
    fireEvent.click(radio(lib.details.groups.columns, choices.two));
    fireEvent.click(screen.getByRole("button", { name: choices.keywords }));
    fireEvent.click(screen.getByRole("button", { name: choices.abstract }));
    fireEvent.change(screen.getByTestId("template-generate-input"), { target: { value: "Margins of 2.5 cm." } });
    expect(request()).toHaveTextContent(
      "Make a LaTeX template for this kind of document: Paper. Columns: Two. Include: References, Keywords. Also, Margins of 2.5 cm.",
    );
    expect([...request().querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual([
      "LaTeX",
      "Paper",
      "Two",
      "References, Keywords",
    ]);
    expect(screen.getByText(lib.details.requestHint)).toBeInTheDocument();
  });

  it("needs a description for Something else before it can go to Review", async () => {
    await toDetails("other");
    expect(screen.getByLabelText(lib.details.describe)).toBe(screen.getByTestId("template-generate-input"));
    expect(screen.getByTestId("template-generate-review")).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId("template-generate-input"), { key: "Enter", metaKey: true });
    expect(currentStep()).toBe("details");
    fireEvent.change(screen.getByTestId("template-generate-input"), { target: { value: "A lab handout" } });
    expect(request()).toHaveTextContent("Make a template for this document, in the format that suits it best: A lab handout");
    fireEvent.keyDown(screen.getByTestId("template-generate-input"), { key: "Enter" });
    expect(currentStep()).toBe("details");
    fireEvent.keyDown(screen.getByTestId("template-generate-input"), { key: "Enter", ctrlKey: true });
    expect(currentStep()).toBe("review");
  });

  it("keeps the format and notes when the kind changes, and drops the picked options", async () => {
    await toDetails();
    fireEvent.click(radio(lib.details.format, "Typst"));
    fireEvent.click(radio(lib.details.groups.columns, choices.two));
    fireEvent.change(screen.getByTestId("template-generate-input"), { target: { value: "Blue headings" } });
    fireEvent.click(stepButton(lib.steps.kind));
    fireEvent.click(screen.getByTestId("template-generate-kind-poster"));
    fireEvent.click(screen.getByTestId("template-generate-next"));
    expect(request()).toHaveTextContent("Make a Typst template for this kind of document: Poster. Size: A0. Columns: Two. Also, Blue headings");
  });
});

describe("TemplateGenerateModal review before sending", () => {
  it("puts the request in the message box and sums up the choices", async () => {
    await toReview();
    expect(currentStep()).toBe("review");
    expect(screen.getByRole("heading", { name: lib.review.heading })).toBeInTheDocument();
    expect(screen.getByTestId("fake-chat")).toHaveTextContent(PAPER_REQUEST);
    const summary = screen.getByRole("list", { name: lib.steps.details });
    expect(within(summary).getAllByRole("button").map((chip) => chip.textContent)).toEqual([
      "Paper",
      lib.details.automatic,
      "Columns: One",
      choices.abstract,
      choices.references,
      lib.review.edit,
    ]);
    expect(props().placeholder).toBe(lib.review.placeholder);
    expect(screen.queryByText(lib.review.attachHint)).toBeNull();
    status({ canSend: true });
    const shownProps = props();
    status({ canSend: true });
    expect(props()).toBe(shownProps);
    expect(screen.getByText(lib.review.attachHint)).toBeInTheDocument();
    expect(screen.queryByTestId("template-generate-preview")).toBeNull();
  });

  it("goes back to Details from Change, a summary chip, Back or the stepper", async () => {
    await toReview();
    fireEvent.click(screen.getByTestId("template-generate-change"));
    expect(currentStep()).toBe("details");
    fireEvent.click(screen.getByTestId("template-generate-review"));
    fireEvent.click(await screen.findByRole("button", { name: "Paper" }));
    expect(currentStep()).toBe("details");
    fireEvent.click(screen.getByTestId("template-generate-review"));
    await screen.findByTestId("fake-chat");
    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.back }));
    expect(currentStep()).toBe("details");
    fireEvent.click(screen.getByTestId("template-generate-review"));
    await screen.findByTestId("fake-chat");
    fireEvent.click(stepButton(lib.steps.details));
    expect(currentStep()).toBe("details");
  });

  it("keeps the person's own edit of the request unless the choices change", async () => {
    await toReview();
    const id = templateDraftId(props().session);
    act(() => useComposerDrafts.getState().setText(id, "My own words"));
    fireEvent.click(screen.getByTestId("template-generate-change"));
    fireEvent.click(screen.getByTestId("template-generate-review"));
    expect(await screen.findByTestId("fake-chat")).toHaveTextContent("My own words");
    fireEvent.click(screen.getByTestId("template-generate-change"));
    fireEvent.click(radio(lib.details.groups.columns, choices.two));
    fireEvent.click(screen.getByTestId("template-generate-review"));
    expect(await screen.findByTestId("fake-chat")).toHaveTextContent("Columns: Two");
  });
});

describe("TemplateGenerateModal review after sending", () => {
  it("splits into the preview and the chat, with Start over and disabled Save and Use until a draft exists", async () => {
    await started();
    expect(screen.getByTestId("template-generate-preview")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: lib.review.heading })).toBeNull();
    expect(screen.getByTestId("template-generate-save")).toBeDisabled();
    expect(screen.getByTestId("template-generate-use")).toBeDisabled();
    expect(screen.getByTestId("template-generate-start-over")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: lib.steps.kind })).toBeNull();
    expect(props().snapshot()).toEqual({ versions: 0, shown: null });
  });

  it("compiles each draft into a new version, shows it with its status, and tells the assistant", async () => {
    await started();
    const compiling = deferred<Compiled>();
    compileGeneratedTemplate.mockReturnValueOnce(compiling.promise);
    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = props().host.submit(DRAFT);
    });
    expect(screen.getByText(lib.review.compiling)).toBeInTheDocument();
    await act(async () => {
      compiling.resolve({ png: PNG, log: "" });
      await first;
    });
    await expect(first).resolves.toEqual({ version: 1, compiled: true, log: "" });
    expect(compileGeneratedTemplate).toHaveBeenCalledWith({
      slug: "workshop-paper",
      name: "Workshop Paper",
      description: "A short paper",
      engine: "typst",
      mainDoc: "main.typ",
      source: "= Workshop",
    });
    expect(screen.getByRole("heading", { name: "Workshop Paper" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: lib.previewAlt })).toHaveAttribute("src", PNG);
    expect(screen.getByTestId("template-generate-result")).toHaveTextContent(lib.review.compiled);
    expect(screen.getByText("Typst")).toBeInTheDocument();
    expect(screen.queryByText(lib.review.versions)).toBeNull();
    expect(props().placeholder).toBe(lib.review.changePlaceholder);
    expect(props().snapshot()).toMatchObject({ versions: 1, shown: { number: 1, compiled: true } });

    fireEvent.click(screen.getByTestId("template-generate-view-code"));
    expect(screen.getByText("= Workshop")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("template-generate-view-preview"));

    await expect(draft({ png: null, log: LOG }, { source: "#broken" })).resolves.toEqual({ version: 2, compiled: false, log: LOG });
    expect(screen.getByTestId("template-generate-result")).toHaveTextContent(lib.review.notCompiled);
    expect(screen.getByText(lib.compileFailed)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Version 2" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Version 1" }));
    expect(screen.getByTestId("template-generate-result")).toHaveTextContent(lib.review.compiled);
    expect(props().snapshot()).toMatchObject({ versions: 2, shown: { number: 1 } });
  });

  it("shows a Markdown draft as code with no compile status, and a failed compile as its error", async () => {
    await started();
    await expect(draft({ png: null, log: "" }, { engine: "markdown", source: "# Notes" })).resolves.toEqual({
      version: 1,
      compiled: null,
      log: "",
    });
    expect(screen.getByText(lib.previewUnsupported)).toBeInTheDocument();
    expect(screen.queryByTestId("template-generate-result")).toBeNull();
    expect(screen.getByText("Markdown")).toBeInTheDocument();

    compileGeneratedTemplate.mockRejectedValueOnce(new Error("Tectonic is missing"));
    let outcome: unknown;
    await act(async () => {
      outcome = await props().host.submit({ ...DRAFT, engine: "xetex" });
    });
    expect(outcome).toMatchObject({ version: 2, compiled: false, log: expect.stringContaining("Tectonic is missing") });
    compileGeneratedTemplate.mockRejectedValueOnce("plain failure");
    await act(async () => {
      outcome = await props().host.submit(DRAFT);
    });
    expect(outcome).toMatchObject({ version: 3, compiled: false, log: expect.stringContaining("plain failure") });
  });

  it("renames a draft that isn't saved, and only the version on show", async () => {
    await started();
    await draft({ png: PNG, log: "" }, { name: "First" });
    await draft({ png: PNG, log: "" });
    fireEvent.click(screen.getByRole("button", { name: lib.review.rename }));
    const name = screen.getByRole("textbox", { name: lib.review.name });
    fireEvent.change(name, { target: { value: "Lab Paper" } });
    fireEvent.keyDown(name, { key: "a" });
    confirmWord(name);
    expect(name).toBeInTheDocument();
    fireEvent.keyDown(name, { key: "Enter" });
    expect(screen.getByRole("heading", { name: "Lab Paper" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: lib.review.rename }));
    fireEvent.blur(screen.getByRole("textbox", { name: lib.review.name }));
    expect(screen.queryByRole("textbox", { name: lib.review.name })).toBeNull();
    fireEvent.click(screen.getByTestId("template-generate-save"));
    await savedButton();
    expect(saveGeneratedTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: "Lab Paper" }), PNG);
    expect(screen.queryByRole("button", { name: lib.review.rename })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Version 1" }));
    expect(screen.getByRole("heading", { name: "First" })).toBeInTheDocument();
  });

  it("saves and removes the template, and says so when either fails", async () => {
    await started();
    await draft({ png: PNG, log: "" });
    fireEvent.click(screen.getByTestId("template-generate-save"));
    const unsave = await savedButton();
    expect(onSaved).toHaveBeenCalledOnce();
    expect(unsave).toHaveTextContent(lib.unsave);
    fireEvent.click(unsave);
    await waitFor(() => expect(deleteGeneratedTemplate).toHaveBeenCalledWith("workshop-paper"));
    expect(await screen.findByTestId("template-generate-save")).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledTimes(2);

    saveGeneratedTemplate.mockRejectedValueOnce(new Error("disk full"));
    fireEvent.click(screen.getByTestId("template-generate-save"));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("save the template", expect.any(Error), lib.saveFailed));

    fireEvent.click(screen.getByTestId("template-generate-save"));
    deleteGeneratedTemplate.mockRejectedValueOnce(new Error("locked"));
    fireEvent.click(await savedButton());
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("remove the template", expect.any(Error), lib.removeFailed));
  });

  it("uses the template by saving it, closing and asking the library to start a project from it", async () => {
    await started();
    await draft({ png: PNG, log: "" });
    const used = vi.fn();
    window.addEventListener("oleafly:use-template", used);
    fireEvent.click(screen.getByTestId("template-generate-use"));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(saveGeneratedTemplate).toHaveBeenCalledOnce();
    expect((used.mock.calls[0][0] as CustomEvent).detail).toEqual({ id: "workshop-paper" });
    window.removeEventListener("oleafly:use-template", used);
  });

  it("uses a template saved earlier without saving it again", async () => {
    await started();
    await draft({ png: PNG, log: "" });
    fireEvent.click(screen.getByTestId("template-generate-save"));
    await savedButton();
    fireEvent.click(screen.getByTestId("template-generate-use"));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(saveGeneratedTemplate).toHaveBeenCalledOnce();
  });

  it("stays open when the template can't be saved for use", async () => {
    await started();
    await draft({ png: PNG, log: "" });
    saveGeneratedTemplate.mockRejectedValueOnce(new Error("disk full"));
    fireEvent.click(screen.getByTestId("template-generate-use"));
    await waitFor(() => expect(notifyError).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("template-generate-use")).toBeEnabled();
  });

  it("starts over after asking, with a new chat and no drafts", async () => {
    await started();
    await draft({ png: PNG, log: "" });
    const first = props().session;
    act(() => useComposerDrafts.getState().setText(templateDraftId(first), "half typed"));
    fireEvent.click(screen.getByTestId("template-generate-start-over"));
    fireEvent.click(screen.getByRole("button", { name: lib.startOver.cancel }));
    expect(screen.getByRole("heading", { name: "Workshop Paper" })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("template-generate-start-over"));
    expect(screen.getByRole("alertdialog", { name: lib.startOver.title })).toHaveTextContent(lib.startOver.description);
    confirmStartOver();
    expect(currentStep()).toBe("kind");
    expect(screen.getByRole("heading", { name: lib.title })).toBeInTheDocument();
    expect(useComposerDrafts.getState().drafts[templateDraftId(first)]).toBeUndefined();
    fireEvent.click(screen.getByTestId("template-generate-next"));
    fireEvent.click(screen.getByTestId("template-generate-review"));
    await screen.findByTestId("fake-chat");
    expect(props().session).not.toBe(first);
    expect(props().snapshot()).toEqual({ versions: 0, shown: null });
  });

  it("drops a draft that finishes compiling after the dialog started over", async () => {
    await started();
    const compiling = deferred<Compiled>();
    compileGeneratedTemplate.mockReturnValueOnce(compiling.promise);
    const submit = props().host.submit;
    let outcome: Promise<unknown> = Promise.resolve();
    act(() => {
      outcome = submit(DRAFT);
    });
    fireEvent.click(screen.getByTestId("template-generate-start-over"));
    confirmStartOver();
    expect(cancelIsolatedCompile).toHaveBeenCalledOnce();
    await act(async () => compiling.resolve({ png: PNG, log: "" }));
    await expect(outcome).resolves.toBeNull();
    expect(screen.queryByRole("heading", { name: "Workshop Paper" })).toBeNull();
  });
});

describe("TemplateGenerateModal closing", () => {
  it("closes at once when there is nothing to lose, and forgets the request", async () => {
    await toReview();
    const id = templateDraftId(props().session);
    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledOnce();
    expect(useComposerDrafts.getState().drafts[id]).toBeUndefined();
    expect(cancelIsolatedCompile).not.toHaveBeenCalled();
  });

  it("asks before closing while the assistant works, and keeps working on No", async () => {
    await started();
    status({ started: true, working: true });
    fireEvent.click(closeButton());
    const question = screen.getByRole("alertdialog", { name: closing.generatingTitle });
    expect(question).toHaveTextContent(closing.generatingDescription);
    fireEvent.click(screen.getByRole("button", { name: closing.generatingCancel }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(closeButton());
    fireEvent.click(screen.getByRole("button", { name: closing.generatingConfirm }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks before closing a version that isn't saved, and closes a saved one without asking", async () => {
    await started();
    await draft({ png: PNG, log: "" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByRole("alertdialog", { name: closing.unsavedTitle })).toHaveTextContent(closing.unsavedDescription);
    fireEvent.click(screen.getByRole("button", { name: closing.unsavedCancel }));
    fireEvent.click(screen.getByTestId("template-generate-save"));
    await savedButton();
    fireEvent.click(closeButton());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stops a compile that is running when it closes, and says so in the log when stopping fails", async () => {
    await started();
    compileGeneratedTemplate.mockReturnValueOnce(new Promise(() => {}));
    act(() => {
      void props().host.submit(DRAFT);
    });
    cancelIsolatedCompile.mockRejectedValueOnce(new Error("nothing to stop"));
    fireEvent.click(closeButton());
    fireEvent.click(screen.getByRole("button", { name: closing.generatingConfirm }));
    expect(cancelIsolatedCompile).toHaveBeenCalledOnce();
    await waitFor(() => expect(logError).toHaveBeenCalledWith("stop template compile", expect.any(Error)));
  });

  it("starts fresh each time it opens, and forgets the request when the library closes it", async () => {
    const view = await renderModal();
    fireEvent.click(screen.getByTestId("template-generate-next"));
    fireEvent.click(screen.getByTestId("template-generate-review"));
    await screen.findByTestId("fake-chat");
    const id = templateDraftId(props().session);
    await act(async () => view.rerender(<TemplateGenerateModal open={false} onClose={onClose} onSaved={onSaved} />));
    expect(useComposerDrafts.getState().drafts[id]).toBeUndefined();
    await act(async () => view.rerender(<TemplateGenerateModal open onClose={onClose} onSaved={onSaved} />));
    expect(currentStep()).toBe("kind");
  });
});
