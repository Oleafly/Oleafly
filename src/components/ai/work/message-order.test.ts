import { describe, expect, it } from "vitest";
import { STOPPED_MARKER } from "@/lib/chat-markers";
import type { ChatMessage, ToolEntry } from "@/store/chats";
import { messageInOrder, withTextMark } from "./message-order";

const tool = (id: string): ToolEntry => ({ id, name: "read_file", status: "done" });
const reply = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role: "assistant", content, ...extra });

describe("withTextMark", () => {
  it("marks where the text so far ends, once for each run of text", () => {
    const first = withTextMark(reply("Reading."), 0);
    expect(first.textMarks).toEqual([{ end: 8, beforeTool: 0 }]);
    expect(withTextMark(first, 1)).toBe(first);
    expect(withTextMark({ ...first, content: "Reading.\n\n" }, 1).textMarks).toHaveLength(1);
    expect(withTextMark({ ...first, content: "Reading.\n\nSearching." }, 2).textMarks).toEqual([
      { end: 8, beforeTool: 0 },
      { end: 20, beforeTool: 2 },
    ]);
  });

  it("leaves a reply with no text alone", () => {
    const empty = reply("");
    expect(withTextMark(empty, 3)).toBe(empty);
  });
});

describe("messageInOrder", () => {
  it("puts each note before the tools it came before and keeps the last text as the answer", () => {
    const message = reply("Reading.\n\nSearching.\n\nAll done.", {
      toolCalls: [tool("a"), tool("b"), tool("c")],
      textMarks: [{ end: 8, beforeTool: 0 }, { end: 20, beforeTool: 2 }],
    });
    const shown = messageInOrder(message);
    expect(shown.content).toBe("All done.");
    expect(shown.interimText).toEqual([
      { id: "text:0", text: "Reading.", beforeTool: 0 },
      { id: "text:1", text: "Searching.", beforeTool: 2 },
    ]);
    expect(shown).not.toHaveProperty("answerBeforeTool");
    expect(message.content).toContain("Reading.");
  });

  it("keeps the newest note as the answer while its tools run", () => {
    const shown = messageInOrder(reply("Reading.", { toolCalls: [tool("a")], textMarks: [{ end: 8, beforeTool: 0 }] }));
    expect(shown).toMatchObject({ content: "Reading.", answerBeforeTool: 0 });
    expect(shown).not.toHaveProperty("interimText");
  });

  it("keeps a stop note with the last text", () => {
    const shown = messageInOrder(
      reply(`Reading.\n\nSearching.\n\n${STOPPED_MARKER}`, {
        toolCalls: [tool("a"), tool("b")],
        textMarks: [{ end: 8, beforeTool: 0 }, { end: 20, beforeTool: 1 }],
      }),
    );
    expect(shown.content).toBe(`Searching.\n\n${STOPPED_MARKER}`);
    expect(shown.interimText?.map((run) => run.text)).toEqual(["Reading."]);
    expect(shown.answerBeforeTool).toBe(1);
  });

  it("survives text that a retry cut short and tools that are gone", () => {
    const shown = messageInOrder(reply("Short", { toolCalls: [tool("a")], textMarks: [{ end: 50, beforeTool: 9 }, { end: 80, beforeTool: 9 }] }));
    expect(shown.content).toBe("Short");
    expect(shown).not.toHaveProperty("answerBeforeTool");
  });

  it("returns a reply without marks, or without text, as it is", () => {
    const plain = reply("Hello");
    expect(messageInOrder(plain)).toBe(plain);
    const blank = reply("", { textMarks: [{ end: 4, beforeTool: 0 }] });
    expect(messageInOrder(blank)).toBe(blank);
  });
});
