import type { SnippetLanguage } from "@oleafly/snippets";

function unescaped(text: string, character: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== character) continue;
    let slashes = 0;
    for (let back = index - 1; back >= 0 && text[back] === "\\"; back -= 1) slashes += 1;
    if (slashes % 2 === 0) count += 1;
  }
  return count;
}

function latexProblems(doc: string): string[] {
  const found: string[] = [];
  if (unescaped(doc, "{") !== unescaped(doc, "}")) found.push("unbalanced braces");
  const stack: string[] = [];
  for (const match of doc.matchAll(/\\(begin|end)\{([^{}]*)\}/gu)) {
    if (match[1] === "begin") stack.push(match[2]);
    else if (stack.pop() !== match[2]) found.push(`\\end{${match[2]}} closes the wrong environment`);
  }
  if (stack.length > 0) found.push(`unclosed \\begin{${stack.join(", ")}}`);
  const lefts = doc.match(/\\left(?![a-zA-Z])/gu)?.length ?? 0;
  const rights = doc.match(/\\right(?![a-zA-Z])/gu)?.length ?? 0;
  if (lefts !== rights) found.push("\\left and \\right do not pair");
  return found;
}

function typstProblems(doc: string): string[] {
  const code = doc.replace(/"(?:[^"\\\n]|\\.)*"/gu, '""');
  return [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
  ]
    .filter(([open, close]) => unescaped(code, open) !== unescaped(code, close))
    .map(([open, close]) => `unbalanced ${open}${close}`);
}

export function wellFormedProblems(language: SnippetLanguage, doc: string): string[] {
  const found: string[] = [];
  if (/\$\{\d|\$\d/u.test(doc.replace(/\\\$/gu, ""))) found.push("template syntax left in the text");
  if (language === "latex") found.push(...latexProblems(doc));
  if (language === "typst") found.push(...typstProblems(doc));
  if (unescaped(doc, "$") % 2 !== 0) found.push("odd number of $");
  return found;
}
