import type { SnippetDialect, SnippetLanguage } from "@oleafly/snippets";
import { projectLanguage } from "@/features/actions/language";
import { completionSyntaxForPath } from "@/lib/document-engine";

const QUARTO_FILE = /\.(?:qmd|rmd)$/iu;

export function snippetLanguageForPath(path: string | null): SnippetLanguage | null {
  const syntax = completionSyntaxForPath(path, "unknown");
  return syntax === "generic" ? null : syntax;
}

/** Whether the file belongs to Quarto or Calepin. A `.qmd` file does in any project. */
export function snippetDialectForPath(path: string | null): SnippetDialect | null {
  const language = snippetLanguageForPath(path);
  if (language === "markdown") return QUARTO_FILE.test(path ?? "") || projectLanguage() === "quarto" ? "quarto" : null;
  return language === "typst" && projectLanguage() === "calepin" ? "calepin" : null;
}
