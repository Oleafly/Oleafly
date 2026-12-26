import { type TemplateToken, templateTokens } from "./template";
import type { ProgramStep, ScriptStep } from "./types";

type Quote = '"' | "'" | null;

function quoteAfter(text: string, before: Quote): Quote {
  let quote = before;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && quote !== "'") index += 1;
    else if (quote === null && (char === '"' || char === "'")) quote = char;
    else if (char === quote) quote = null;
  }
  return quote;
}

/** A value as the script reads it: from its environment, or as one of its own arguments. */
function reference(token: TemplateToken, quote: Quote, position: number, powershell: boolean): string {
  if (token.kind === "unknown") return `\${${token.name}}`;
  if (token.kind === "files") return powershell ? `(Resolve-Path -Relative ${token.pattern})` : token.pattern;
  if (powershell) {
    const value = token.kind === "variable" ? `$env:OLEAFLY_${token.name}` : `$args[${position - 1}]`;
    return quote === '"' ? `$(${value})` : value;
  }
  const value = token.kind === "variable" ? `\${OLEAFLY_${token.name}}` : `\${${position}}`;
  if (quote === '"') return value;
  return quote === "'" ? `'"${value}"'` : `"${value}"`;
}

/**
 * Turns a command that needs a shell into a script. Values never become part
 * of the code: it reads them as variables, so a file name can't add a command.
 */
export function scriptFromCommand(step: ProgramStep, language: "shell" | "powershell"): ScriptStep {
  const { command, folder, input, output, outputFile, keepGoing, onlyIf } = step;
  const asked: string[] = [];
  const args: string[] = [];
  let code = "";
  let at = 0;
  let quote: Quote = null;
  for (const token of templateTokens(command)) {
    const text = command.slice(at, token.from);
    code += text;
    quote = quoteAfter(text, quote);
    if (token.kind === "question" && !asked.includes(token.question.number)) {
      asked.push(token.question.number);
      args.push(command.slice(token.from, token.to));
    }
    const position = token.kind === "question" ? asked.indexOf(token.question.number) + 1 : 0;
    code += reference(token, quote, position, language === "powershell");
    at = token.to;
  }
  return {
    kind: "script",
    language,
    code: code + command.slice(at),
    args: args.join(" "),
    folder,
    input,
    output: output === "terminal" ? "log" : output,
    keepGoing,
    ...(outputFile === undefined ? {} : { outputFile }),
    ...(onlyIf === undefined ? {} : { onlyIf }),
  };
}
