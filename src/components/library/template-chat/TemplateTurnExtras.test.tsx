// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import enLibrary from "@/i18n/locales/en/library.json" with { type: "json" };
import { repairRequest } from "@/features/template-generate";
import type { ChatMessage, ToolEntry } from "@/store/chats";
import { TemplateTurnExtras } from "./TemplateTurnExtras";
import { ASK_CHOICE, SET_TEMPLATE, SUGGEST_CHANGES } from "./template-tools";

const lib = enLibrary.generate;
const LOG = "main.typ:4:12: error: unknown variable: colums";
const OTHER = lib.question.other;

function call(name: string, output: unknown, status: ToolEntry["status"] = "done"): ToolEntry {
  return { id: `${name}-${Math.random()}`, name, status, output: JSON.stringify(output) };
}

function reply(...toolCalls: ToolEntry[]): ChatMessage {
  return { role: "assistant", content: "Here it is.", toolCalls };
}

function show(message: ChatMessage, latest = true) {
  const send = vi.fn();
  const view = render(<TemplateTurnExtras message={message} send={send} latest={latest} />);
  return { send, ...view };
}

describe("TemplateTurnExtras", () => {
  it("shows nothing under an older reply, or under a reply with nothing to offer", () => {
    const failed = reply(call(SET_TEMPLATE, { success: false, version: 1, compiled: false, log: LOG }, "error"));
    expect(show(failed, false).container).toBeEmptyDOMElement();
    expect(show(reply(call(SET_TEMPLATE, { success: true, version: 1, compiled: true, log: "" }))).container).toBeEmptyDOMElement();
    expect(show({ role: "assistant", content: "Hi" }).container).toBeEmptyDOMElement();
  });

  it("offers a fix for a draft that didn't compile, and shows the log on request", () => {
    const { send } = show(reply(call(SET_TEMPLATE, { success: false, version: 2, compiled: false, log: LOG }, "error")));
    const problem = screen.getByTestId("template-generate-problem");
    expect(problem).toHaveTextContent(lib.compileWarning);
    const toggle = within(problem).getByRole("button", { name: lib.compileLog });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(problem).getByText(LOG)).toBeInTheDocument();
    fireEvent.click(within(problem).getByRole("button", { name: lib.review.fix }));
    expect(send).toHaveBeenCalledWith(repairRequest(LOG));
    expect(within(problem).getByRole("button", { name: lib.review.fix })).toBeDisabled();
  });

  it("offers no log button when the failed compile left no log", () => {
    show(reply(call(SET_TEMPLATE, { success: false, version: 2, compiled: false, log: "" }, "error")));
    expect(screen.queryByRole("button", { name: lib.compileLog })).toBeNull();
  });

  it("sends a suggestion as the next message, once", () => {
    const { send } = show(reply(call(SUGGEST_CHANGES, { suggestions: ["Add a table of contents", "Use a sans serif font"] })));
    const list = screen.getByRole("list", { name: lib.question.suggestions });
    fireEvent.click(within(list).getByRole("button", { name: "Use a sans serif font" }));
    fireEvent.click(within(list).getByRole("button", { name: "Add a table of contents" }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("Use a sans serif font");
  });

  it("sends the option picked for a question", () => {
    const { send } = show(
      reply(call(ASK_CHOICE, { question: "One column or two?", options: [{ label: "One" }, { label: "Two", detail: "Fits more" }] })),
    );
    const question = screen.getByRole("region", { name: "One column or two?" });
    expect(within(question).getByText("Fits more")).toBeInTheDocument();
    expect(within(question).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(question).getByRole("button", { name: /Two/ }));
    expect(send).toHaveBeenCalledWith("Two");
  });

  it("sends an answer of the person's own when the question allows one", () => {
    const { send } = show(
      reply(call(ASK_CHOICE, { question: "Which font?", options: ["Serif", "Sans serif"], allow_other: true })),
    );
    const question = screen.getByTestId("template-generate-question");
    const box = within(question).getByRole("textbox", { name: OTHER });
    const submit = within(question).getByRole("button", { name: lib.question.send });
    expect(submit).toBeDisabled();
    fireEvent.submit(box);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "  Garamond  " } });
    fireEvent.click(submit);
    expect(send).toHaveBeenCalledWith("Garamond");
    expect(box).toBeDisabled();
  });

  it("shows the fix, the question and the suggestions of one reply together", () => {
    show(
      reply(
        call(SET_TEMPLATE, { success: false, version: 1, compiled: false, log: LOG }, "error"),
        call(ASK_CHOICE, { question: "Keep going?", options: ["Yes", "No"] }),
        call(SUGGEST_CHANGES, { suggestions: ["Add a logo"] }),
      ),
    );
    expect(screen.getByTestId("template-generate-problem")).toBeInTheDocument();
    expect(screen.getByTestId("template-generate-question")).toBeInTheDocument();
    expect(screen.getByTestId("template-generate-suggestions")).toBeInTheDocument();
  });
});
