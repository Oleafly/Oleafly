import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), logError: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { maskLatexForProseRegions, type ProofreadingInput, type ProofreadingResult } from "@oleafly/editor/prose";
import { useSettingsStore } from "@/store/settings";
import {
  forgetLanguageTool,
  isLocalServer,
  languageToolCode,
  proseChunks,
  usesLanguageTool,
  withLanguageTool,
} from "./language-tool";

const LANGUAGES = ["de-DE", "en-US", "fr", "pt-BR", "pt-PT"];
let findings: (text: string) => unknown[] = () => [];

function request(text: string, overrides: Partial<ProofreadingInput> = {}): ProofreadingInput {
  return {
    identity: { projectId: "p", path: "main.tex", revision: 1, requestGeneration: 1, surface: "source" },
    format: "latex",
    mode: "combined",
    text,
    ignoredWords: [],
    preferences: { showRegionalism: true, showWordChoice: true, dialect: "american", dictionaryLocale: "de_DE" },
    ...overrides,
  } as ProofreadingInput;
}

function result(text: string): ProofreadingResult {
  const { prose, masked } = maskLatexForProseRegions(text);
  return {
    protocolVersion: 2,
    type: "result",
    requestId: 1,
    identity: request(text).identity,
    status: "ready",
    diagnostics: [],
    prose: { text: prose, map: null, masked: masked.map(({ from, to }) => ({ from, to })) },
  };
}

function finding(text: string, wrong: string, extra: Record<string, unknown> = {}) {
  const offset = text.indexOf(wrong);
  return offset < 0
    ? []
    : [{ offset, length: wrong.length, message: "Falsch", rule: "DE_RULE", category: "GRAMMAR", issue: "grammar", replacements: ["richtig"], ...extra }];
}

const run = (text: string, live = () => true, overrides: Partial<ProofreadingInput> = {}) =>
  withLanguageTool(request(text, overrides), result(text), live);

beforeEach(() => {
  forgetLanguageTool();
  mocks.logError.mockClear();
  findings = () => [];
  mocks.invoke.mockReset().mockImplementation(async (command: string, args: { text: string }) =>
    command === "language_tool_status" ? { languages: LANGUAGES } : findings(args.text),
  );
  useSettingsStore.setState({
    languageTool: true,
    languageToolServer: "http://localhost:8081",
    languageToolForEnglish: false,
    harperDisabledRules: [],
    offline: false,
  });
});

const sent = () => mocks.invoke.mock.calls.filter(([command]) => command === "language_tool_check").map(([, args]) => args as { text: string; language: string });

describe("when LanguageTool checks a document", () => {
  it("leaves English to Harper unless asked", () => {
    expect(usesLanguageTool("de_DE")).toBe(true);
    expect(usesLanguageTool("en_GB")).toBe(false);
    useSettingsStore.setState({ languageToolForEnglish: true });
    expect(usesLanguageTool("en_GB")).toBe(true);
    useSettingsStore.setState({ languageTool: false });
    expect(usesLanguageTool("de_DE")).toBe(false);
  });

  it("picks the closest language the server knows", () => {
    expect(languageToolCode("de_DE", LANGUAGES)).toBe("de-DE");
    expect(languageToolCode("fr_FR", LANGUAGES)).toBe("fr");
    expect(languageToolCode("de_AT", LANGUAGES)).toBe("de-DE");
    expect(languageToolCode("pt_BR", LANGUAGES)).toBe("pt-BR");
    expect(languageToolCode("fi_FI", LANGUAGES)).toBeNull();
  });

  it("knows which servers are on this computer", () => {
    for (const server of ["http://localhost:8081", "http://127.0.0.1:8010/v2", "http://[::1]:8081"]) expect(isLocalServer(server)).toBe(true);
    for (const server of ["https://api.languagetool.org", "http://localhost.example.com", "http://192.168.1.4"]) expect(isLocalServer(server)).toBe(false);
  });
});

describe("proseChunks", () => {
  it("keeps every word at its place and splits at blank lines", () => {
    const text = `  Eins zwei.\n\nDrei vier.\n \n\nFünf.\n\n   \n`;
    for (const limit of [1, 12, 1_000]) {
      const chunks = proseChunks(text, limit);
      for (const chunk of chunks) expect(text.slice(chunk.from, chunk.from + chunk.text.length)).toBe(chunk.text);
      expect(chunks.map((chunk) => chunk.text).join(" ").replace(/\s+/gu, " ")).toBe("Eins zwei. Drei vier. Fünf.");
    }
    expect(proseChunks(text, 1)).toHaveLength(3);
    expect(proseChunks(text, 1_000)).toHaveLength(1);
  });

  it("cuts a very long paragraph between words and skips text without letters", () => {
    const chunks = proseChunks("wort ".repeat(5_000), 1_500);
    expect(chunks.every((chunk) => chunk.text.length <= 6_000 && !/^ort|wor$/u.test(chunk.text))).toBe(true);
    expect(proseChunks(" 12 + 4 \n\n ... ", 10)).toEqual([]);
  });
});

describe("withLanguageTool", () => {
  it("places findings in the source, past commands and math", async () => {
    const text = String.raw`\section{Titel} Das \emph{Haus} mit $x^2$ hat Fehlr und mehr.`;
    findings = (chunk) => finding(chunk, "Fehlr");
    const checked = await run(text);
    expect(checked.status).toBe("ready");
    expect(checked).not.toHaveProperty("prose");
    expect(checked.diagnostics).toEqual([
      expect.objectContaining({
        from: text.indexOf("Fehlr"),
        to: text.indexOf("Fehlr") + 5,
        word: "Fehlr",
        source: "languagetool",
        rule: "DE_RULE",
        kind: "Grammar",
        suggestions: [{ text: "richtig", kind: 0 }],
      }),
    ]);
    expect(sent()[0]).toMatchObject({ language: "de-DE", server: "http://localhost:8081", offline: false });
    expect(sent()[0].text).not.toContain("\\");
  });

  it("maps findings through a Markdown position map", async () => {
    const text = "ab **Fehlr**";
    const prose = { text: "ab Fehlr", map: [0, 1, 2, 5, 6, 7, 8, 9], masked: [] };
    findings = (chunk) => finding(chunk, "Fehlr");
    const checked = await withLanguageTool(request(text, { format: "markdown" }), { ...result(text), prose }, () => true);
    expect(checked.diagnostics[0]).toMatchObject({ from: 5, to: 10, word: "Fehlr" });
  });

  it("sends only paragraphs that changed", async () => {
    const paragraphs = Array.from({ length: 5 }, (_, index) => `Absatz ${"wort ".repeat(320)} ${index}.`);
    await run(paragraphs.join("\n\n"));
    const first = sent().length;
    expect(first).toBe(5);
    paragraphs[2] = `${paragraphs[2]} Neu.`;
    await run(paragraphs.join("\n\n"));
    expect(sent()).toHaveLength(first + 1);
    expect(sent().at(-1)?.text).toContain("Neu.");
  });

  it("drops findings over markup, turned off rules, dismissed ones and regional notes", async () => {
    const math = "Der Wert $x$ ist gut.";
    findings = (chunk) => [{ ...finding(chunk, "ist")[0], offset: chunk.indexOf("Wert") + 5, length: 2 }];
    expect((await run(math)).diagnostics).toEqual([]);

    const text = "Das ist Fehlr hier.";
    findings = (chunk) => finding(chunk, "Fehlr");
    useSettingsStore.setState({ harperDisabledRules: ["DE_RULE"] });
    expect((await run(text)).diagnostics).toEqual([]);
    useSettingsStore.setState({ harperDisabledRules: [] });
    const { grammarSuppressionKey } = await import("@oleafly/editor/prose");
    const suppressions = [grammarSuppressionKey("DE_RULE", text, text.indexOf("Fehlr"))];
    expect((await run(text, () => true, { suppressions })).diagnostics).toEqual([]);

    forgetLanguageTool();
    findings = (chunk) => finding(chunk, "Fehlr", { issue: "locale-violation" });
    const preferences = { ...request(text).preferences, showRegionalism: false };
    expect((await run(text, () => true, { preferences })).diagnostics).toEqual([]);
  });

  it("keeps spelling findings and says why when the server can't help", async () => {
    const text = "Das ist gut.";
    const spelling = { from: 0, to: 3, message: "", kind: "Spelling", source: "hunspell" as const, word: "Das", suggestions: [], rule: null };
    const input = { ...result(text), diagnostics: [spelling] };
    mocks.invoke.mockRejectedValue('oleafly-error:{"code":"language_tool.unreachable"}');
    const failed = await withLanguageTool(request(text), input, () => true);
    expect(failed).toMatchObject({ status: "partial", diagnostics: [spelling] });
    expect(failed.message).toBeTruthy();

    mocks.invoke.mockReset().mockResolvedValue({ languages: ["fr"] });
    expect(await withLanguageTool(request(text), input, () => true)).toMatchObject({ status: "partial", diagnostics: [spelling] });
  });

  it("asks for the languages again after a failure", async () => {
    mocks.invoke.mockRejectedValueOnce("down");
    expect((await run("Das ist gut.")).status).toBe("partial");
    expect((await run("Das ist gut.")).status).toBe("ready");
  });

  it("stops sending once a newer request took over", async () => {
    let live = true;
    findings = () => {
      live = false;
      return [];
    };
    await run(Array.from({ length: 30 }, (_, index) => `Absatz ${index} ${"wort ".repeat(400)}`).join("\n\n"), () => live);
    expect(sent().length).toBeLessThan(10);
  });

  it("sends one large piece at a time to a server elsewhere", async () => {
    useSettingsStore.setState({ languageToolServer: "https://api.languagetool.org" });
    let active = 0;
    let most = 0;
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "language_tool_status") return { languages: LANGUAGES };
      active += 1;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return [];
    });
    await run(Array.from({ length: 30 }, () => `${"wort ".repeat(300)}`).join("\n\n"));
    expect(most).toBe(1);
    expect(sent().length).toBeLessThan(6);
  });
});
