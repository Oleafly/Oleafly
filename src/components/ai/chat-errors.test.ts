import { describe, expect, it } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { formatError, formatToolOutput, friendlyHint } from "./chat-errors";

const chatCopy = enAi.chat;

describe("formatToolOutput", () => {
  it("shows a text payload's content field as readable text", () => {
    const out = formatToolOutput({
      path: "bare_adv.tex",
      truncated: false,
      content: "% The publisher's ID mark\n\\IEEEpubid{0000}",
    });
    expect(out).toBe("% The publisher's ID mark\n\\IEEEpubid{0000}");
  });

  it("keeps plain strings and surfaces errors", () => {
    expect(formatToolOutput("done")).toBe("done");
    expect(formatToolOutput({ error: "file not found" })).toBe("Error: file not found");
  });

  it("shows a coded tool error as its sentence, not the raw envelope", () => {
    const refused = `@oleafly/error:${JSON.stringify({
      code: "project.folder_read_only",
      params: { name: "main.tex" },
      detail: null,
    })}`;
    expect(formatToolOutput({ error: refused })).toBe(
      "Error: Oleafly can't make this change because main.tex or its folder is read-only. Copy the folder you opened into your library and edit it there.",
    );
  });

  it("pretty-prints structured payloads without a content field", () => {
    const out = formatToolOutput({ files: [{ path: "a.tex" }] });
    expect(out).toContain('"a.tex"');
    expect(out).toContain("\n");
  });

  it("reads a string, a content field, an error field, and anything else", () => {
    expect(formatToolOutput("plain")).toBe("plain");
    expect(formatToolOutput({ content: "from content" })).toBe("from content");
    expect(formatToolOutput({ error: "boom" })).toBe(
      chatCopy.toolOutputError.replace("{{message}}", "boom"),
    );
    expect(formatToolOutput({ n: 1 })).toContain("\"n\": 1");
  });
});

describe("friendlyHint", () => {
  const modelMenu = chatCopy.errorHints.where.modelMenu;
  const inSettings = chatCopy.errorHints.where.inSettings;

  it("explains a retired or restricted model", () => {
    const hint = friendlyHint(
      "The provider returned 404. This model models/gemini-2.5-pro is no longer available to new users. Please update your code to use models/gemini-3.1-pro-preview for the latest features and improvements.",
      404,
    );
    expect(hint).toContain("retired or restricted this model");

    expect(friendlyHint("The model `grok-2` was deprecated on 2026-01-01.")).toContain(
      "retired or restricted",
    );
    expect(friendlyHint("model_not_found: deepseek-chat")).toContain("retired or restricted");
  });

  it("keeps credential problems ahead of model problems", () => {
    expect(friendlyHint("invalid api key", 401)).toContain("API key");
  });

  it("explains a capacity spike", () => {
    const hint = friendlyHint(
      "The provider returned 503. This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.",
      503,
    );
    expect(hint).toContain("overloaded");
  });

  it("stays quiet on errors it does not recognize", () => {
    expect(friendlyHint("something odd happened")).toBeNull();
  });

  it("names the surface the user should fix the key on", () => {
    expect(friendlyHint("invalid api key")).toBe(
      chatCopy.errorHints.invalidKey.replace("{{where}}", modelMenu),
    );
    expect(friendlyHint("invalid api key", undefined, "settings")).toBe(
      chatCopy.errorHints.invalidKey.replace("{{where}}", inSettings),
    );
  });

  it("recognises each provider failure it knows how to explain", () => {
    expect(friendlyHint("", 402)).toBe(
      chatCopy.errorHints.outOfCredits.replace("{{where}}", modelMenu),
    );
    expect(friendlyHint("", 429)).toBe(
      chatCopy.errorHints.rateLimited.replace("{{where}}", modelMenu),
    );
    expect(friendlyHint("this model has been retired")).toBe(
      chatCopy.errorHints.retiredModel.replace("{{where}}", modelMenu),
    );
    expect(friendlyHint("", 503)).toBe(
      chatCopy.errorHints.overloaded.replace("{{where}}", modelMenu),
    );
    expect(friendlyHint("fetch failed")).toBe(chatCopy.errorHints.unreachable);
    expect(friendlyHint("something else entirely")).toBeNull();
  });

  it("explains the run loop's own failure sentences", () => {
    expect(friendlyHint("Could not reach the provider. error sending request")).toBe(
      chatCopy.errorHints.unreachable,
    );
    expect(friendlyHint("The request timed out.")).toBe(
      chatCopy.errorHints.timedOut.replace("{{where}}", modelMenu),
    );
    expect(friendlyHint("The model returned nothing.")).toBe(
      chatCopy.errorHints.emptyReply.replace("{{where}}", modelMenu),
    );
    expect(friendlyHint("", 422)).toBe(
      chatCopy.errorHints.invalidRequest.replace("{{where}}", modelMenu),
    );
  });
});

describe("formatError", () => {
  it("formats string overload errors returned as run outcomes", () => {
    const formatted = formatError(
      "The provider returned 503. This model is currently experiencing high demand.",
      "Google Gemini",
    );
    expect(formatted).toContain("Google Gemini");
    expect(formatted).toContain("overloaded");
  });

  it("prefers a friendly hint and keeps the raw detail", () => {
    const shown = formatError(
      { message: "Unauthorized", statusCode: 401, responseBody: "{\"error\":{\"message\":\"bad key\"}}" },
      "OpenAI",
    );

    expect(shown).toContain("OpenAI");
    expect(shown).toContain(
      chatCopy.errorHints.invalidKey.replace(
        "{{where}}",
        chatCopy.errorHints.where.modelMenu,
      ),
    );
    expect(shown).toContain("bad key");
  });

  it("falls back to the raw name, message, and status", () => {
    const shown = formatError({
      name: "TypeError",
      message: "something odd",
      status: 500,
      responseBody: "not json",
    });

    expect(shown).toContain("TypeError");
    expect(shown).toContain("something odd");
    expect(shown).toContain("500");
    expect(shown).toContain("not json");
  });

  it("describes a value that is not an error object at all", () => {
    expect(formatError("plain string")).toContain("plain string");
  });

  it("maps a run's error kind and status before reading its words", () => {
    const where = chatCopy.errorHints.where.modelMenu;
    const hint = (key: keyof typeof chatCopy.errorHints) =>
      (chatCopy.errorHints[key] as string).replace("{{where}}", where);
    expect(formatError("Could not reach the provider. dns error", "DeepSeek", "transport")).toBe(
      `⚠ DeepSeek: ${chatCopy.errorHints.unreachable}`,
    );
    expect(formatError("The request timed out.", "DeepSeek", "timeout")).toBe(
      `⚠ DeepSeek: ${hint("timedOut")}`,
    );
    expect(formatError("The provider returned 500. Internal error", "DeepSeek", "provider")).toBe(
      `⚠ DeepSeek: ${hint("serverError")} (HTTP 500)`,
    );
    expect(
      formatError(
        "The provider returned 503. The provider ran out of capacity before the reply finished.",
        "DeepSeek",
        "provider",
      ),
    ).toBe(`⚠ DeepSeek: ${hint("overloaded")} (HTTP 503)`);
    expect(formatError("The provider returned 422. Invalid Parameters", "DeepSeek", "provider")).toBe(
      `⚠ DeepSeek: ${hint("invalidRequest")} (HTTP 422)`,
    );
    expect(formatError("The provider returned 401. Authentication Fails", "DeepSeek", "auth")).toBe(
      `⚠ DeepSeek: ${hint("invalidKey")} (HTTP 401)`,
    );
    expect(formatError(new Error("[timeout] The request timed out."), "DeepSeek")).toBe(
      `⚠ DeepSeek: ${hint("timedOut")}`,
    );
  });
});

describe("formatToolOutput and formatError edge cases", () => {
  it("pretty-prints records without content and names values JSON cannot encode", () => {
    expect(formatToolOutput({ files: 2 })).toBe('{\n  "files": 2\n}');
    expect(formatToolOutput(undefined)).toBe("undefined");
    expect(formatToolOutput(null)).toBe("null");
  });

  it("keeps a plain-text response body and the status in the raw detail", () => {
    const error = Object.assign(new Error("Bad gateway"), {
      statusCode: 502,
      responseBody: "<html>upstream timed out</html>",
    });

    expect(formatError(error, "OpenAI")).toBe(
      "⚠ OpenAI: Error Bad gateway (HTTP 502) → <html>upstream timed out</html>",
    );
  });

  it("uses a JSON body that carries no error message as the detail", () => {
    const error = Object.assign(new Error("Request failed"), {
      status: 500,
      responseBody: JSON.stringify({ detail: "boom" }),
    });

    expect(formatError(error)).toBe('⚠ Error Request failed (HTTP 500) → {"detail":"boom"}');
  });

  it("adds the HTTP status to a friendly hint when there is no body", () => {
    const error = Object.assign(new Error("Too many requests"), { statusCode: 429 });

    expect(formatError(error)).toMatch(/ \(HTTP 429\)$/u);
  });

  it("falls back to the value itself when an object has no name or message", () => {
    expect(formatError({ code: 7 })).toBe("⚠ [object Object]");
  });
});
