import { describe, expect, it } from "vitest";
import { convertLegacy, looksLegacy } from "./legacy";
import { importTexstudioMacro } from "./import";
import { fromRecipe, toRecipe } from "./recipe";
import { templateTokens } from "./template";
import { programStep } from "./types";

// When a pattern tried a long run again from every place in it, 40,000 took one to five seconds and this many would take
// minutes. Read once, each takes a few milliseconds, so the limit leaves room for a slow machine that measures coverage.
const MANY = 200_000;
const LIMIT_MS = 4000;
const tabs = "\t".repeat(MANY);
const nothing = { snippet: () => null, action: () => null };
const macro = (tag: string) => importTexstudioMacro(JSON.stringify({ formatVersion: 2, name: "m", type: "Snippet", tag }));

describe("long input", () => {
  it.each<[string, () => unknown]>([
    ["spaces in an old command", () => convertLegacy(`x${tabs}y`)],
    ["spaces before a separator", () => convertLegacy(`x${tabs}y | z`)],
    ["spaces after a TeXstudio command", () => convertLegacy(`txs:///x${tabs}a\nb`)],
    ["the check for an old command", () => looksLegacy(`x${tabs}y`)],
    ["spaces in a step", () => toRecipe([programStep(`x${tabs}y`)], nothing)],
    ["spaces after a system", () => fromRecipe(`x\n macos:${tabs}a\rb`, nothing)],
    ["spaces after a script's language", () => fromRecipe(`\`\`\`python${tabs}a\rb`, nothing)],
    ["spaces after a command's word", () => fromRecipe(`@x${tabs}a\rb`, nothing)],
    ["file lists that never end", () => templateTokens("${FILES:|".repeat(MANY))],
    ["questions that never end", () => templateTokens("${1:".repeat(MANY))],
    ["choices that end once", () => templateTokens(`${"${1|".repeat(MANY)}}`)],
    ["macro fields that never end", () => macro("%<%(".repeat(MANY))],
  ])("%s is read quickly", (_name, read) => {
    const start = performance.now();
    read();
    expect(performance.now() - start).toBeLessThan(LIMIT_MS);
  });
});
