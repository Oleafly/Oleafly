import { describe, expect, it } from "vitest";
import {
  extractPlaceholders,
  extractTags,
  flattenCatalog,
  pluralCategories,
  pluralSuffix,
  validateCatalog,
  validateSourceCatalog,
} from "./catalog";

const flat = (value: unknown) => flattenCatalog(value);

describe("catalog helpers", () => {
  it("flattens nested objects into dotted keys", () => {
    expect([...flat({ a: { b: "x", c: { d: "y" } }, e: "z" }).entries()]).toEqual([
      ["a.b", "x"],
      ["a.c.d", "y"],
      ["e", "z"],
    ]);
  });

  it("extracts placeholders and tags", () => {
    expect(extractPlaceholders("Deleted {{name}} from {{ folder }}")).toEqual(["folder", "name"]);
    expect(extractTags("Read the <docsLink>guide</docsLink> or <br/>")).toEqual(["br", "docsLink", "docsLink"]);
  });

  it("reads plural suffixes and CLDR categories", () => {
    expect(pluralSuffix("files_one")).toBe("one");
    expect(pluralSuffix("files")).toBeNull();
    expect(pluralCategories("zh-Hans")).toEqual(["other"]);
    expect(pluralCategories("en")).toEqual(["one", "other"]);
  });
});

describe("validateCatalog", () => {
  const source = flat({
    save: "Save",
    deleted: "Deleted {{name}}",
    files_one: "{{count}} file",
    files_other: "{{count}} files",
    link: "Open the <docsLink>guide</docsLink>",
  });

  it("accepts a complete, consistent translation", () => {
    const target = flat({
      save: "保存",
      deleted: "已删除 {{name}}",
      files_other: "{{count}} 个文件",
      link: "打开<docsLink>指南</docsLink>",
    });
    expect(validateCatalog("common", "zh-Hans", source, target, {})).toEqual([]);
  });

  it("reports missing, extra, empty and mismatched entries", () => {
    const target = flat({
      save: "",
      deleted: "已删除 {{title}}",
      files_one: "{{count}} 个文件",
      files_other: "{{count}} 个文件",
      link: "打开指南",
      extra: "多余",
    });
    const messages = validateCatalog("common", "zh-Hans", source, target, {}).map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringContaining("empty"),
        expect.stringContaining("placeholders"),
        expect.stringContaining('plural category "one"'),
        expect.stringContaining("tags"),
        expect.stringContaining("not in the source"),
      ]),
    );
  });

  it("rejects semicolons in every locale, half-width and full-width", () => {
    const english = validateSourceCatalog("common", "en", flat({ note: "Runs locally; nothing is sent." }), {});
    expect(english.map((issue) => issue.message)).toEqual(["value contains a semicolon"]);

    const target = flat({
      save: "Speichern",
      deleted: "{{name}} gelöscht; prüfen",
      files_one: "{{count}} Datei",
      files_other: "{{count}} Dateien",
      link: "Öffne den <docsLink>Leitfaden</docsLink>",
    });
    expect(validateCatalog("common", "de", source, target, {}).map((issue) => issue.key)).toEqual(["deleted"]);
    const chinese = flat({
      save: "保存",
      deleted: "已删除{{name}}；请检查",
      files_other: "{{count}}个文件",
      link: "打开<docsLink>指南</docsLink>",
    });
    expect(validateCatalog("common", "zh-Hans", source, chinese, {}).map((issue) => issue.message)).toContain(
      "value contains a semicolon",
    );
  });

  it("enforces the Chinese style rules", () => {
    const target = flat({
      save: "保存 ",
      deleted: "已删除{{name}},请检查",
      files_other: "{{count}}个文件",
      link: "打开<docsLink>「指南」</docsLink>——现在",
    });
    const messages = validateCatalog("common", "zh-Hans", source, target, {}).map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringContaining("whitespace"),
        expect.stringContaining("half-width"),
        expect.stringContaining("corner brackets"),
        expect.stringContaining("em dash"),
      ]),
    );
  });

  it("requires every plural category the target locale has, even ones English lacks", () => {
    const complete = flat({
      save: "Enregistrer",
      deleted: "{{name}} supprimé",
      files_one: "{{count}} fichier",
      files_many: "{{count}} fichiers",
      files_other: "{{count}} fichiers",
      link: "Ouvrir le <docsLink>guide</docsLink>",
    });
    expect(validateCatalog("common", "fr", source, complete, {})).toEqual([]);

    const partial = flat({
      save: "Enregistrer",
      deleted: "{{name}} supprimé",
      files_one: "{{count}} fichier",
      files_other: "{{count}} fichiers",
      link: "Ouvrir le <docsLink>guide</docsLink>",
    });
    expect(validateCatalog("common", "fr", source, partial, {}).map((i) => `${i.key}: ${i.message}`)).toEqual([
      'files_many: plural category "many" is missing for fr',
    ]);
  });

  it("still rejects a plural form the locale does not have and a base the source lacks", () => {
    const target = flat({
      save: "保存",
      deleted: "已删除 {{name}}",
      files_other: "{{count}} 个文件",
      files_many: "{{count}} 个文件",
      folders_other: "{{count}} 个文件夹",
      link: "打开<docsLink>指南</docsLink>",
    });
    expect(validateCatalog("common", "zh-Hans", source, target, {}).map((i) => i.key)).toEqual([
      "files_many",
      "folders_other",
    ]);
  });

  it("keeps do-not-translate terms verbatim", () => {
    const src = flat({ tip: "Compile with LaTeX" });
    const target = flat({ tip: "使用乳胶编译" });
    const issues = validateCatalog("common", "zh-Hans", src, target, { doNotTranslate: ["LaTeX"] });
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("LaTeX")]);
  });

  it("reports a sentence that is still in English, but not a name or a short label", () => {
    const src = flat({
      ask: "Oleafly only asks once.",
      label: "Fast math",
      authors: "{{name}} et al.",
      title: "Attention Is All You Need",
      command: "biber knitr shell",
    });
    const issues = validateCatalog("common", "de", src, src, { doNotTranslate: ["Oleafly", "biber", "knitr", "shell"] });
    expect(issues.map((issue) => `${issue.level} ${issue.key}: ${issue.message}`)).toEqual([
      "error ask: value is still in English",
    ]);
  });

  it("validates the English source on its own", () => {
    const src = flat({ a: "Bad — dash", b: "Trailing ", files_many: "x" });
    const messages = validateSourceCatalog("common", "en", src, {}).map((i) => i.message);
    expect(messages).toHaveLength(3);
  });
});
