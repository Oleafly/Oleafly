// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { isProofreadingWorkerResponse, PROOFREADING_PROTOCOL_VERSION, type ProofreadingRequest, type ProofreadingResult } from "@oleafly/editor";

const postMessage = vi.fn();
let nextId = 0;

async function analyze(text: string, mode: ProofreadingRequest["mode"], format: ProofreadingRequest["format"] = "latex"): Promise<ProofreadingResult> {
  const id = ++nextId;
  const data: ProofreadingRequest = {
    protocolVersion: PROOFREADING_PROTOCOL_VERSION,
    type: "proofread",
    requestId: id,
    identity: { projectId: "p", path: `${id}.tex`, revision: id, requestGeneration: id, surface: "source" },
    format,
    mode,
    text,
    ignoredWords: [],
    preferences: { showRegionalism: true, showWordChoice: true, dialect: "american", dictionaryLocale: "de_DE", grammarElsewhere: true },
  };
  window.dispatchEvent(new MessageEvent("message", { data }));
  const reply = () => postMessage.mock.calls.find(([response]) => response.requestId === id)?.[0];
  await vi.waitFor(() => expect(reply()).toBeDefined(), { timeout: 20_000 });
  expect(isProofreadingWorkerResponse(reply())).toBe(true);
  return reply();
}

beforeAll(async () => {
  vi.stubGlobal("postMessage", postMessage);
  await import("./proofreading.worker");
  const file = (extension: string) =>
    new Uint8Array(readFileSync(path.join(process.cwd(), "public/dictionaries", `de_DE.${extension}`)));
  const data = { protocolVersion: PROOFREADING_PROTOCOL_VERSION, type: "dictionary", locale: "de_DE", aff: file("aff"), dic: file("dic") };
  window.dispatchEvent(new MessageEvent("message", { data }));
});

describe("grammar checked by a server", () => {
  it("omits a foreign language from the base grammar check without moving the next word", async () => {
    const source = "Heute \\foreignlanguage{spanish}{Buenos días} morgen.";
    const result = await analyze(source, "grammar");
    expect(result.prose?.text).not.toContain("Buenos");
    expect(result.prose?.text.indexOf("morgen")).toBe(source.indexOf("morgen"));
  });

  const text = String.raw`Das \emph{Huas} ist gut $x$.`;

  it("hands the prose over with the spelling findings and no Harper findings", async () => {
    const result = await analyze(text, "combined");
    expect(result.diagnostics.map(({ source, word }) => [source, word])).toEqual([["hunspell", "Huas"]]);
    expect(result.prose?.text).toHaveLength(text.length);
    expect(result.prose?.text).not.toContain("\\emph");
    expect(result.prose?.map).toBeNull();
    expect(result.prose?.masked.length).toBeGreaterThan(0);
    expect((await analyze(text, "combined")).prose?.text).toBe(result.prose?.text);
  }, 30_000);

  it("hands over the prose alone when spelling is off, with a map for Markdown", async () => {
    const result = await analyze("Some **bold** text.", "grammar", "markdown");
    expect(result.diagnostics).toEqual([]);
    expect(result.prose?.map).toHaveLength(result.prose?.text.length ?? 0);
  });
});
