import {
  LanguageSupport,
  StreamLanguage,
  type StreamParser,
  type StringStream,
} from "@codemirror/language";
import { bibtexEntryHead } from "./bibtex-entries";
import { textDirection } from "./text-direction";

type Mode =
  | "top"
  | "afterType"
  | "key"
  | "fieldName"
  | "eq"
  | "value"
  | "quoteString"
  | "braceString"
  | "afterValue"
  | "commentBody";

type Directive = "entry" | "string" | "preamble" | "comment";

export interface BibtexState {
  mode: Mode;
  braceDepth: number;
  directive: Directive;
  entryOpen: "{" | "(";
}

type BibtexModeToken = (
  stream: StringStream,
  state: BibtexState,
) => string | null;

function bibtexTop(stream: StringStream, state: BibtexState): string | null {
  const match = stream.match(/^@([a-zA-Z][a-zA-Z0-9_-]*)/);
  if (match) {
    const name =
      typeof match === "boolean" ? "" : (match[1] ?? "").toLowerCase();
    state.directive =
      name === "string" || name === "preamble" || name === "comment"
        ? name
        : "entry";
    state.mode = "afterType";
    return state.directive === "comment" ? "comment" : "keyword";
  }
  stream.next();
  return null;
}

function bibtexEntryBodyMode(directive: Directive): Mode {
  if (directive === "comment") return "commentBody";
  if (directive === "string") return "fieldName";
  if (directive === "preamble") return "value";
  return "key";
}

function bibtexAfterType(
  stream: StringStream,
  state: BibtexState,
): string | null {
  const ch = stream.next();
  if (ch === "{" || ch === "(") {
    state.entryOpen = ch;
    state.mode = bibtexEntryBodyMode(state.directive);
    if (state.directive === "comment") state.braceDepth = 1;
    return state.directive === "comment" ? "comment" : "bracket";
  }
  return null;
}

function entryClose(state: BibtexState): "}" | ")" {
  return state.entryOpen === "(" ? ")" : "}";
}

function bibtexKey(stream: StringStream, state: BibtexState): string | null {
  if (stream.match(/^[^,{}()\s%]+/)) {
    state.mode = "fieldName";
    return "labelName";
  }
  if (stream.peek() === ",") {
    stream.next();
    state.mode = "fieldName";
    return null;
  }
  const ch = stream.next();
  if (ch === entryClose(state)) {
    state.mode = "top";
    return "bracket";
  }
  return ch === "}" || ch === ")" ? "bracket" : null;
}

function bibtexFieldName(
  stream: StringStream,
  state: BibtexState,
): string | null {
  if (stream.match(/^[a-zA-Z][a-zA-Z0-9_+:-]*/)) {
    state.mode = "eq";
    return "property";
  }
  const ch = stream.next();
  if (ch === entryClose(state)) {
    state.mode = "top";
    return "bracket";
  }
  return null;
}

function bibtexEq(stream: StringStream, state: BibtexState): string | null {
  const ch = stream.next();
  if (ch === "=") {
    state.mode = "value";
    return "operator";
  }
  if (ch === entryClose(state)) {
    state.mode = "top";
    return "bracket";
  }
  if (ch === ",") state.mode = "fieldName";
  return null;
}

function bibtexValue(stream: StringStream, state: BibtexState): string | null {
  if (stream.eat('"')) {
    state.mode = "quoteString";
    state.braceDepth = 0;
    return "string";
  }
  if (stream.eat("{")) {
    state.mode = "braceString";
    state.braceDepth = 1;
    return "string";
  }
  if (stream.match(/^\d+/)) {
    state.mode = "afterValue";
    return "number";
  }
  if (stream.match(/^[a-zA-Z][a-zA-Z0-9_:-]*/)) {
    state.mode = "afterValue";
    return "variableName";
  }
  if (stream.eat("#")) {
    return "operator";
  }
  const ch = stream.next();
  if (ch === entryClose(state)) {
    state.mode = "top";
    return "bracket";
  }
  return ch === "}" || ch === ")" ? "bracket" : null;
}

function bibtexQuoteString(
  stream: StringStream,
  state: BibtexState,
): string | null {
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === "\\") {
      if (!stream.eol()) stream.next();
    } else if (ch === "{") {
      state.braceDepth += 1;
    } else if (ch === "}") {
      state.braceDepth = Math.max(0, state.braceDepth - 1);
    } else if (ch === '"' && state.braceDepth === 0) {
      state.mode = "afterValue";
      break;
    }
  }
  return "string";
}

function bibtexBraceString(
  stream: StringStream,
  state: BibtexState,
): string | null {
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === "\\") {
      if (!stream.eol()) stream.next();
    } else if (ch === "{") {
      state.braceDepth += 1;
    } else if (ch === "}") {
      state.braceDepth -= 1;
      if (state.braceDepth === 0) {
        state.mode = "afterValue";
        break;
      }
    }
  }
  return "string";
}

function bibtexAfterValue(
  stream: StringStream,
  state: BibtexState,
): string | null {
  const ch = stream.next();
  if (ch === "#") {
    state.mode = "value";
    return "operator";
  }
  if (ch === ",") {
    state.mode = "fieldName";
    return null;
  }
  if (ch === entryClose(state)) {
    state.mode = "top";
    return "bracket";
  }
  return null;
}

function bibtexCommentBody(
  stream: StringStream,
  state: BibtexState,
): string | null {
  const opening = state.entryOpen;
  const closing = opening === "{" ? "}" : ")";
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === "\\") {
      if (!stream.eol()) stream.next();
      continue;
    }
    if (ch === opening) {
      state.braceDepth += 1;
    } else if (ch === closing) {
      state.braceDepth -= 1;
      if (state.braceDepth === 0) {
        state.mode = "top";
        state.directive = "entry";
        break;
      }
    }
  }
  return "comment";
}

const BIBTEX_MODE_TOKENS: Record<Mode, BibtexModeToken> = {
  top: bibtexTop,
  afterType: bibtexAfterType,
  key: bibtexKey,
  fieldName: bibtexFieldName,
  eq: bibtexEq,
  value: bibtexValue,
  quoteString: bibtexQuoteString,
  braceString: bibtexBraceString,
  afterValue: bibtexAfterValue,
  commentBody: bibtexCommentBody,
};

export const bibtexParser: StreamParser<BibtexState> = {
  startState: () => ({
    mode: "top",
    braceDepth: 0,
    directive: "entry",
    entryOpen: "{",
  }),
  token(stream, state) {
    if (
      state.mode !== "top" &&
      state.mode !== "commentBody" &&
      stream.sol() &&
      bibtexEntryHead(stream.string)
    ) {
      state.mode = "top";
      state.braceDepth = 0;
      state.directive = "entry";
    }

    if (state.mode !== "quoteString" && state.mode !== "braceString") {
      if (stream.eatSpace()) return null;
      if (state.mode !== "commentBody" && stream.match("%")) {
        stream.skipToEnd();
        return "comment";
      }
    }

    const modeToken: BibtexModeToken | undefined =
      BIBTEX_MODE_TOKENS[state.mode];
    if (!modeToken) {
      stream.next();
      return null;
    }
    return modeToken(stream, state);
  },
};

const bibtexLanguageData = {
  commentTokens: { line: "%" },
  closeBrackets: { brackets: ["{", '"', "("] },
};

export const bibtexStreamLanguage = StreamLanguage.define({ ...bibtexParser, languageData: bibtexLanguageData });

export const bibtexLanguage = () => new LanguageSupport(bibtexStreamLanguage, textDirection("bibtex"));
