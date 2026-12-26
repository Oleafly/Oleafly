import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { type EditorState, type Extension, RangeSetBuilder, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, placeholder as placeholderText, WidgetType } from "@codemirror/view";
import { ACTION_VARIABLES, type ActionVariable, onOneLine, type TemplateToken, templateTokens } from "@oleafly/actions";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { editorTheme } from "@/components/editor/cm/theme";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuItemText, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { i18n } from "@/i18n";
import { currentValue } from "@/features/actions/current-values";
import { cn } from "@/lib/utils";

export const variableLabel = (name: ActionVariable): string => i18n.t(($) => $.automation.variables[name]);

const VARIABLE_GROUPS: readonly { id: "document" | "build" | "editor" | "project"; names: readonly ActionVariable[] }[] = [
  { id: "document", names: ["MAIN_FILE", "MAIN_NAME", "OPEN_FILE", "OPEN_NAME"] },
  { id: "build", names: ["PDF_FILE", "BUILD_FOLDER", "BUILD_NAME"] },
  { id: "editor", names: ["SELECTION", "WORD", "LINE", "COLUMN", "CURRENT_DATE"] },
  { id: "project", names: ["PROJECT_FOLDER", "PROJECT_NAME"] },
];

const token = (inside: string) => `\${${inside}}`;
const EXTRAS = [
  { id: "text", insert: token("1:value") },
  { id: "choice", insert: token("1|first,second|") },
  { id: "file", insert: token("1@file") },
  { id: "label", insert: token("1@label") },
  { id: "cite", insert: token("1@cite") },
  { id: "files", insert: token("FILES:*.tex") },
] as const;

export function tokenLabel(token: TemplateToken): string {
  switch (token.kind) {
    case "variable":
      return variableLabel(token.name);
    case "files":
      return i18n.t(($) => $.automation.chips.files, { pattern: token.pattern });
    case "unknown":
      return token.name;
    case "question": {
      const { kind, options, fallback } = token.question;
      if (kind === "choice") return i18n.t(($) => $.automation.chips.choice, { options: options.join(" / ") });
      if (kind === "text") return i18n.t(($) => $.automation.chips.text, { value: fallback || token.question.number });
      return i18n.t(($) => $.automation.chips[kind]);
    }
  }
}

class Chip extends WidgetType {
  constructor(
    readonly label: string,
    readonly kind: TemplateToken["kind"],
  ) {
    super();
  }
  eq(other: Chip) {
    return other.label === this.label && other.kind === this.kind;
  }
  toDOM() {
    const chip = document.createElement("span");
    const variant = this.kind === "question" ? "primaryGhost" : this.kind === "unknown" ? "destructive" : "info";
    chip.className = cn(badgeVariants({ variant, size: "sm" }), "mx-px max-w-60 truncate align-baseline font-sans text-[0.6875rem]");
    chip.textContent = this.label;
    return chip;
  }
  ignoreEvent() {
    return false;
  }
}

function decorate(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const token of templateTokens(state.doc.toString())) builder.add(token.from, token.to, Decoration.replace({ widget: new Chip(tokenLabel(token), token.kind) }));
  return builder.finish();
}

/** Draws `${MAIN_FILE}` as a chip that reads "Main file". The text underneath stays as it is. */
export const templateChips = StateField.define<DecorationSet>({
  create: decorate,
  update: (value, transaction) => (transaction.docChanged ? decorate(transaction.state) : value),
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
});

export function variableCompletions(context: CompletionContext): CompletionResult | null {
  const typed = context.matchBefore(/\$\{?[\w ]*$/u);
  if (!typed) return null;
  const words = typed.text.replace(/[${]/gu, "").toLowerCase();
  const options: Completion[] = [
    ...ACTION_VARIABLES.map((name) => ({ label: variableLabel(name), detail: currentValue(name), apply: `\${${name}}` })),
    ...EXTRAS.map(({ id, insert }) => ({ label: i18n.t(($) => $.automation.insert[id].label), detail: i18n.t(($) => $.automation.insert[id].about), apply: insert })),
  ];
  return { from: typed.from, filter: false, options: options.filter((option) => `${option.label} ${option.apply}`.toLowerCase().includes(words)) };
}

const FIELD_THEME = EditorView.theme({
  "&.cm-editor": { height: "auto", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { padding: "7px 0" },
  ".cm-line": { padding: "0 10px" },
  ".cm-scroller": { overflow: "visible" },
  ".cm-activeLine": { backgroundColor: "transparent" },
});

export interface CommandFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  multiline?: boolean;
  /** Scripts keep `${ }` for their own language. */
  chips?: boolean;
  language?: Extension;
  autoFocus?: boolean;
  onView?: (view: EditorView | null) => void;
  className?: string;
}

export function CommandField({ value, onChange, label, placeholder = "", multiline = false, chips = true, language, autoFocus = false, onView, className }: Readonly<CommandFieldProps>) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, onView, value });
  latest.current = { onChange, onView, value };
  useEffect(() => {
    if (!host.current) return;
    const made = new EditorView({
      parent: host.current,
      doc: latest.current.value,
      extensions: [
        history(),
        // Enter stays free for the form in a one line field.
        keymap.of([...(multiline ? [] : [{ key: "Enter", run: () => true }]), ...defaultKeymap, ...historyKeymap]),
        chips ? [autocompletion({ override: [variableCompletions], icons: false }), templateChips] : [],
        EditorView.lineWrapping,
        language ?? [],
        editorTheme(),
        FIELD_THEME,
        placeholderText(placeholder),
        EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const text = update.state.doc.toString();
          latest.current.onChange(multiline || !text.includes("\n") ? text : onOneLine(text));
        }),
      ],
    });
    view.current = made;
    latest.current.onView?.(made);
    if (autoFocus) made.focus();
    return () => {
      latest.current.onView?.(null);
      view.current = null;
      made.destroy();
    };
  }, [autoFocus, chips, label, language, multiline, placeholder]);
  useEffect(() => {
    const current = view.current;
    if (!current || current.state.doc.toString() === value) return;
    if (!multiline && onOneLine(current.state.doc.toString()) === value) return;
    current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: value } });
  }, [multiline, value]);
  return (
    <div
      ref={host}
      data-modal-escape-inner=""
      className={cn("min-w-0 rounded-md border border-input bg-background focus-within:border-primary [&_.cm-editor]:text-[0.8125rem]", className)}
    />
  );
}

export function InsertMenu({ view, size = "sm" }: Readonly<{ view: () => EditorView | null; size?: "sm" | "compact" }>) {
  const { t } = useTranslation(["automation"]);
  const insert = (text: string) =>
    // The menu gives the focus back first.
    setTimeout(() => {
      const target = view();
      if (!target) return;
      target.dispatch(target.state.replaceSelection(text));
      target.focus();
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" size={size}>
          {t(($) => $.automation.insert.button)}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-96 w-80 overflow-y-auto">
        {VARIABLE_GROUPS.map((group) => (
          <div key={group.id}>
            <DropdownMenuLabel>{t(($) => $.automation.insert.groups[group.id])}</DropdownMenuLabel>
            {group.names.map((name) => (
              <DropdownMenuItem key={name} onSelect={() => insert(`\${${name}}`)}>
                <span className="shrink-0">{variableLabel(name)}</span>
                <span className="ml-auto min-w-0 truncate pl-4 font-mono text-xs text-muted-foreground">{currentValue(name)}</span>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
        <DropdownMenuLabel>{t(($) => $.automation.insert.groups.ask)}</DropdownMenuLabel>
        {EXTRAS.map(({ id, insert: text }) => (
          <DropdownMenuItem key={id} onSelect={() => insert(text)}>
            <DropdownMenuItemText label={t(($) => $.automation.insert[id].label)} detail={t(($) => $.automation.insert[id].about)} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
