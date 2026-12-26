import { type CSSProperties, createContext, type FC, type KeyboardEvent, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { type EditorMessageKey, editorMessage } from "../../../messages";
import { pressedKey } from "../../../pressed-key";
import type { TextRange } from "../../../typst-arguments";
import type { TypstFieldKind, TypstFormField } from "../../../typst-forms";
import type { CommitResult } from "./commit";
import { type DetailsRenderer, type FormImagePort, ImageControl, ImagesControl } from "./ImageControls";
import { captioned, type FormImage, withAlt } from "./images";
import {
  canClear,
  type FieldEdit,
  type FieldState,
  type FieldValue,
  type FormCallModel,
  type NumberProblem,
  type NumberKind,
  numberProblem,
  type ReadOnlyReason,
  type ScaleKind,
  scaleStep,
} from "./model";

export type HistoryCommand = "undo" | "redo";

export interface FormFieldsProps {
  readonly model: FormCallModel;
  readonly drafts?: Map<string, string>;
  readonly readOnly: boolean;
  onCommit(field: number, edit: FieldEdit): Promise<CommitResult>;
  onReveal(range: TextRange): void;
  onHistory(command: HistoryCommand): void;
  readonly images?: FormImagePort | null;
}

export const FormSaves = createContext<((save: Promise<boolean>) => void) | null>(null);

const SUMMARY_LENGTH = 40;
const graphemes =
  typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

function* characters(line: string): Generator<string> {
  if (!graphemes) {
    yield* line;
    return;
  }
  for (const { segment } of graphemes.segment(line)) yield segment;
}

export function shortSummary(summary: string | null): string | null {
  if (summary === null) return null;
  const line = summary.replaceAll(/\s+/gu, " ").trim();
  if (line === "") return null;
  if (line.length <= SUMMARY_LENGTH) return line;
  const kept: string[] = [];
  for (const character of characters(line)) {
    if (kept.length === SUMMARY_LENGTH) return `${kept.slice(0, -1).join("").trimEnd()}…`;
    kept.push(character);
  }
  return line;
}

export function historyCommand(event: {
  readonly key: string;
  readonly code?: string;
  readonly keyCode?: number;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}): HistoryCommand | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = pressedKey(event);
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" ? "redo" : null;
}

// An Enter or Escape that confirms or cancels an IME candidate belongs to the IME. WebKit sends
// that key after compositionend, with keyCode 229 and isComposing false.
export function imeKeyEvent(event: { readonly isComposing?: boolean; readonly keyCode?: number }): boolean {
  return event.isComposing === true || event.keyCode === 229;
}

function composing(event: KeyboardEvent): boolean {
  return imeKeyEvent(event.nativeEvent);
}

type EditingDocument = { execCommand(command: string): boolean };

const REASONS: Record<ReadOnlyReason, EditorMessageKey> = {
  expression: "visual.typst.forms.reason.expression",
  kind: "visual.typst.forms.reason.kind",
  unknownOption: "visual.typst.forms.reason.unknownOption",
  locked: "visual.typst.forms.reason.locked",
};

type Problem = "invalid" | "refused" | "readOnly" | "stale" | NumberProblem | null;

interface ControlProps {
  readonly id: string;
  readonly field: TypstFormField;
  readonly state: FieldState;
  readonly disabled: boolean;
  commit(edit: FieldEdit): Promise<CommitResult>;
  report(problem: Problem): void;
  onHistory(command: HistoryCommand): void;
}

function committedText(state: FieldState): string {
  if (state.status !== "value") return "";
  return typeof state.value.value === "string" ? state.value.value : String(state.value.value);
}

function defaultText(field: TypstFormField): string | null {
  const kind = field.kind;
  if (!("default" in kind) || kind.default === null) return null;
  if (kind.type === "choice") return kind.options.find((option) => option.value === kind.default)?.label ?? kind.default;
  if (kind.type === "toggle") return editorMessage(kind.default ? "visual.typst.forms.on" : "visual.typst.forms.off");
  return String(kind.default);
}

function problemFor(result: CommitResult): Problem {
  return result.ok ? null : result.reason;
}

function rangeMessage(kind: TypstFieldKind): string {
  if (kind.type !== "number" && kind.type !== "scale") return editorMessage("visual.typst.forms.invalid");
  const { min, max } = kind;
  if (min !== null && max !== null) return editorMessage("visual.typst.forms.between", { min: String(min), max: String(max) });
  if (min !== null) return editorMessage("visual.typst.forms.atLeast", { min: String(min) });
  return editorMessage("visual.typst.forms.atMost", { max: String(max) });
}

const PROBLEM_MESSAGES: Record<"invalid" | "readOnly" | "stale" | "number", EditorMessageKey> = {
  invalid: "visual.typst.forms.invalid",
  readOnly: "visual.typst.forms.readOnly",
  stale: "visual.typst.forms.stale",
  number: "visual.typst.forms.invalidNumber",
};

function problemMessage(problem: Exclude<Problem, null | "refused">, field: TypstFormField): string {
  return problem === "range" ? rangeMessage(field.kind) : editorMessage(PROBLEM_MESSAGES[problem]);
}

function historyKeyDown(event: KeyboardEvent, onHistory: (command: HistoryCommand) => void): boolean {
  const command = historyCommand(event);
  if (!command) return false;
  event.preventDefault();
  onHistory(command);
  return true;
}

export function steppedNumber(kind: NumberKind, text: string, direction: 1 | -1): string | null {
  if (text.trim() === "") return String(kind.default ?? kind.min ?? 0);
  const current = Number(text);
  if (!Number.isFinite(current)) return null;
  let next = Number.parseFloat((current + direction * (kind.step ?? 1)).toPrecision(12));
  if (kind.integer) next = Math.round(next);
  if (kind.min !== null) next = Math.max(kind.min, next);
  if (kind.max !== null) next = Math.min(kind.max, next);
  return String(next);
}

const DraftControl: FC<
  ControlProps & { readonly multiline: boolean; readonly drafts?: Map<string, string>; readonly label?: string }
> = ({
  label,
  id,
  field,
  state,
  disabled,
  drafts,
  multiline,
  commit,
  report,
  onHistory,
}) => {
  const committed = committedText(state);
  const key = fieldKey(field);
  const [draft, setDraft] = useState<string | null>(() => drafts?.get(key) ?? null);
  const keepDraft = (next: string | null) => {
    setDraft(next);
    if (next === null) drafts?.delete(key);
    else drafts?.set(key, next);
  };
  const value = draft ?? committed;
  const kind = field.kind;
  const element = useRef<HTMLElement | null>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const track = useContext(FormSaves);
  const dirty = draft !== null && draft !== committed;

  const edit = (text: string): FieldEdit | Exclude<Problem, null> => {
    if (kind.type === "number") {
      if (text.trim() === "") return canClear(field, state) ? { clear: true } : "number";
      const number = Number(text);
      return numberProblem(kind, number) ?? { set: { type: "number", value: number } };
    }
    const type = kind.type === "content" ? "content" : "text";
    return { set: { type, value: text } as FieldValue };
  };

  const save = (): Promise<boolean> => {
    if (saving.current) return saving.current;
    if (draft === null) return Promise.resolve(true);
    if (draft === committed) {
      keepDraft(null);
      return Promise.resolve(true);
    }
    const next = edit(draft);
    if (typeof next === "string") {
      report(next);
      return Promise.resolve(false);
    }
    const pending = commit(next)
      .then((result) => {
        const problem = problemFor(result);
        report(problem);
        if (!problem) keepDraft(null);
        return problem === null;
      })
      .finally(() => {
        saving.current = null;
      });
    saving.current = pending;
    return pending;
  };
  const latestSave = useRef(save);
  latestSave.current = save;
  const editing = draft !== null;

  useEffect(() => {
    if (!editing) return undefined;
    const onMouseDown = (event: MouseEvent) => {
      const form = element.current?.closest(".ofl-visual-form-fields");
      if (form && !form.contains(event.target as Node)) void latestSave.current();
    };
    // CodeMirror drops a card once it scrolls far enough away, and the draft with it. Focus
    // leaves the field, which commits it, as soon as the field is out of the editor's view.
    const onScroll = () => {
      const node = element.current;
      const scroller = node?.closest(".cm-scroller");
      if (!node || !scroller || node !== document.activeElement) return;
      const box = node.getBoundingClientRect();
      const visible = scroller.getBoundingClientRect();
      if (box.bottom < visible.top || box.top > visible.bottom) node.blur();
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [editing]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (composing(event)) return;
    const command = historyCommand(event);
    if (command) {
      event.preventDefault();
      if (dirty) (document as unknown as EditingDocument).execCommand(command);
      else onHistory(command);
      return;
    }
    if (event.key === "Escape" && draft !== null) {
      event.preventDefault();
      keepDraft(null);
      report(null);
    } else if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void save();
    } else if (kind.type === "number" && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      const stepped = steppedNumber(kind, value, event.key === "ArrowUp" ? 1 : -1);
      if (stepped === null) return;
      event.preventDefault();
      keepDraft(stepped);
      report(null);
    }
  };

  const shared = {
    id,
    ref: (node: HTMLElement | null) => {
      element.current = node;
    },
    className: "ofl-visual-form-input",
    "aria-label": label,
    dir: "auto",
    value,
    disabled,
    placeholder: field.placeholder ?? defaultText(field) ?? undefined,
    "data-ofl-form-draft": dirty ? "" : undefined,
    onChange: (event: { target: { value: string } }) => keepDraft(event.target.value),
    onBlur: () => {
      const pending = save();
      track?.(pending);
    },
    onKeyDown,
  };
  if (multiline) return <textarea {...shared} rows={Math.min(8, Math.max(2, value.split("\n").length))} />;
  if (kind.type === "number") {
    // A text field: a number input reads text such as "2,5" or "3e" as empty on some engines,
    // which would clear the argument, and in WebView2 the mouse wheel changes a focused one.
    return (
      <input
        {...shared}
        type="text"
        className="ofl-visual-form-input ofl-visual-form-number"
        inputMode={kind.integer ? "numeric" : "decimal"}
        autoComplete="off"
        spellCheck={false}
      />
    );
  }
  return <input {...shared} type="text" />;
};

const ChoiceControl: FC<ControlProps> = ({ id, field, state, disabled, commit, report, onHistory }) => {
  const kind = field.kind;
  if (kind.type !== "choice") return null;
  const current = state.status === "value" ? committedText(state) : "";
  const fallback = defaultText(field);
  const unset = fallback
    ? editorMessage("visual.typst.forms.notSetDefault", { value: fallback })
    : editorMessage("visual.typst.forms.notSet");
  const clearable = !field.required && "named" in field.arg;
  return (
    <span className="ofl-visual-form-select">
      <select
        id={id}
        className="ofl-visual-form-input"
        value={current}
        disabled={disabled}
        data-unset={current === "" ? "" : undefined}
        onKeyDown={(event) => historyKeyDown(event, onHistory)}
        onChange={(event) => {
          const next = event.target.value;
          const edit: FieldEdit = next === "" ? { clear: true } : { set: { type: "choice", value: next } };
          void commit(edit).then((result) => report(problemFor(result)));
        }}
      >
        {(clearable || current === "") && (
          <option value="" disabled={!clearable}>
            {field.required ? editorMessage("visual.typst.forms.missing") : unset}
          </option>
        )}
        {kind.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
};

function scaleShare(kind: ScaleKind, value: number): number {
  const span = kind.max - kind.min;
  return span > 0 ? Math.min(1, Math.max(0, (value - kind.min) / span)) : 0;
}

const ScaleControl: FC<ControlProps & { readonly kind: ScaleKind }> = ({ id, kind, state, disabled, commit, report, onHistory }) => {
  const [dragged, setDragged] = useState<string | null>(null);
  const element = useRef<HTMLInputElement>(null);
  const written = state.status === "value" ? committedText(state) : null;
  const shown = dragged ?? written;
  const position = shown ?? String(kind.default ?? kind.min);
  const save = useRef<(text: string) => void>(() => undefined);
  save.current = (text) => {
    if (text === written) {
      setDragged(null);
      return;
    }
    void commit({ set: { type: "scale", value: Number(text) } }).then((result) => {
      setDragged(null);
      report(problemFor(result));
    });
  };
  useEffect(() => {
    const input = element.current;
    const onRelease = () => {
      input?.focus({ preventScroll: true });
      save.current(input?.value ?? "");
    };
    input?.addEventListener("change", onRelease);
    return () => input?.removeEventListener("change", onRelease);
  }, []);
  const onPointerDown = () => {
    const input = element.current;
    const start = input?.value;
    const onUp = () => {
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (!input?.isConnected) return;
      input.focus({ preventScroll: true });
      if (input.value === start) save.current(input.value);
    };
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };
  return (
    <>
      <input
        id={id}
        ref={element}
        type="range"
        className="ofl-visual-form-scale"
        min={kind.min}
        max={kind.max}
        step={scaleStep(kind)}
        value={position}
        style={{ "--ofl-share": `${scaleShare(kind, Number(position)) * 100}%` } as CSSProperties}
        disabled={disabled}
        data-unset={shown === null ? "" : undefined}
        onPointerDown={onPointerDown}
        onKeyDown={(event) => {
          if (historyKeyDown(event, onHistory) || written !== null || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          save.current(event.currentTarget.value);
        }}
        onChange={(event) => setDragged(event.target.value)}
      />
      <output className="ofl-visual-form-scale-value" htmlFor={id} aria-hidden="true">
        {shown ?? "–"}
      </output>
    </>
  );
};

const ToggleControl: FC<ControlProps> = ({ id, field, state, disabled, commit, report, onHistory }) => {
  const kind = field.kind;
  const checked = state.status === "value" ? state.value.value === true : kind.type === "toggle" && kind.default === true;
  return (
    <input
      id={id}
      type="checkbox"
      role="switch"
      className="ofl-visual-form-switch"
      checked={checked}
      aria-checked={checked}
      disabled={disabled}
      onKeyDown={(event) => historyKeyDown(event, onHistory)}
      onChange={(event) => {
        void commit({ set: { type: "toggle", value: event.target.checked } }).then((result) => report(problemFor(result)));
      }}
    />
  );
};

const NO_IMAGES: readonly FormImage[] = [];

function detailField(arg: string, label: string, placeholder: string, kind: TypstFieldKind): TypstFormField {
  return { arg: { named: arg }, label, help: null, placeholder, required: false, kind };
}

function detailState(text: string | null, type: "text" | "content"): FieldState {
  if (text === null) return { status: "absent" };
  return { status: "value", value: { type, value: text }, node: { from: 0, to: 0 }, written: type === "content" ? "content" : "str", layout: null };
}

const ImageField: FC<ControlProps & { readonly port: FormImagePort | null; readonly drafts?: Map<string, string> }> = ({
  id,
  field,
  state,
  disabled,
  port,
  drafts,
  commit,
  report,
  onHistory,
}) => {
  const kind = field.kind;
  if (kind.type !== "image") return null;
  const save = (edit: FieldEdit) =>
    commit(edit).then((result) => {
      report(problemFor(result));
      return result;
    });
  const argument = "named" in field.arg ? field.arg.named : String(field.arg.positional);
  const captionField = (key: string, name: string) =>
    detailField(`${argument}/${key}/caption`, name, editorMessage("visual.typst.forms.caption"), { type: "content" });
  const altField = (key: string, name: string) =>
    detailField(`${argument}/${key}/alt`, name, editorMessage("visual.typst.forms.altText"), {
      type: "text",
      multiline: false,
      default: null,
    });
  const forget = (key: string) => {
    drafts?.delete(fieldKey(captionField(key, "")));
    drafts?.delete(fieldKey(altField(key, "")));
  };
  const textOf = (edit: FieldEdit) => ("set" in edit && typeof edit.set.value === "string" ? edit.set.value : "");
  const details: DetailsRenderer = ({ key, name, image, update }) => (
    <div className="ofl-visual-form-image-details">
      {kind.caption && (
        <DraftControl
          id={`${id}-${key}-caption`}
          label={editorMessage("visual.typst.forms.captionFor", { name })}
          field={captionField(key, name)}
          state={detailState(image.caption?.text ?? null, "content")}
          disabled={disabled}
          drafts={drafts}
          multiline
          commit={(edit) => update((current) => captioned(current, textOf(edit)))}
          report={report}
          onHistory={onHistory}
        />
      )}
      <DraftControl
        id={`${id}-${key}-alt`}
        label={editorMessage("visual.typst.forms.altTextFor", { name })}
        field={altField(key, name)}
        state={detailState(image.alt, "text")}
        disabled={disabled}
        drafts={drafts}
        multiline={false}
        commit={(edit) => update((current) => withAlt(current, textOf(edit)))}
        report={report}
        onHistory={onHistory}
      />
    </div>
  );
  const images = state.status === "value" && state.value.type === "image" ? state.value.value : NO_IMAGES;
  const set = (next: readonly FormImage[]): FieldEdit =>
    next.length === 0 && canClear(field, state) ? { clear: true } : { set: { type: "image", value: next } };
  if (kind.multiple) {
    return (
      <ImagesControl
        id={id}
        label={field.label}
        images={images}
        disabled={disabled}
        port={port}
        details={details}
        min={kind.minItems}
        max={kind.maxItems}
        onRemoved={forget}
        onChange={(next) => save(set(next))}
      />
    );
  }
  return (
    <ImageControl
      id={id}
      label={field.label}
      image={images[0] ?? null}
      removable={!field.required}
      disabled={disabled}
      port={port}
      details={details}
      onChange={(next) => {
        if (next?.path !== images[0]?.path) forget("single");
        return save(set(next ? [next] : []));
      }}
    />
  );
};

const FieldRow: FC<{
  readonly field: TypstFormField;
  readonly state: FieldState;
  readonly readOnly: boolean;
  readonly drafts?: Map<string, string>;
  readonly callRange: TextRange;
  readonly images: FormImagePort | null;
  commit(edit: FieldEdit): Promise<CommitResult>;
  onReveal(range: TextRange): void;
  onHistory(command: HistoryCommand): void;
}> = ({ field, state, readOnly, drafts, callRange, images, commit, onReveal, onHistory }) => {
  const id = useId();
  const [problem, setProblem] = useState<Problem>(null);
  const kind = field.kind;
  const controlProps: ControlProps = { id, field, state, disabled: readOnly, commit, report: setProblem, onHistory };
  let control: ReactNode;
  if (state.status === "readonly") {
    control = state.source ? (
      <code className="ofl-visual-form-source">{state.source}</code>
    ) : (
      <span className="ofl-visual-form-empty" aria-hidden="true" />
    );
  } else if (kind.type === "image") {
    control = <ImageField {...controlProps} port={images} drafts={drafts} />;
  } else if (kind.type === "choice") {
    control = <ChoiceControl {...controlProps} />;
  } else if (kind.type === "toggle") {
    control = <ToggleControl {...controlProps} />;
  } else if (kind.type === "scale") {
    control = <ScaleControl {...controlProps} kind={kind} />;
  } else {
    const multiline = kind.type === "content" || (kind.type === "text" && (kind.multiline || /[\r\n]/u.test(committedText(state))));
    control = <DraftControl {...controlProps} drafts={drafts} multiline={multiline} />;
  }
  const missing = state.status === "absent" && field.required;
  const fallback = state.status === "absent" && !field.required && kind.type !== "choice" ? defaultText(field) : null;
  const revealable = !readOnly;
  return (
    <div className="ofl-visual-form-field" data-field-kind={kind.type} data-field-status={state.status}>
      <label className="ofl-visual-form-label" htmlFor={kind.type === "image" ? undefined : id}>
        {field.label}
      </label>
      <div className="ofl-visual-form-value">
        <div className="ofl-visual-form-control">{control}</div>
        {state.status === "readonly" && (
          <div className="ofl-visual-form-hint">
            {editorMessage(REASONS[state.reason])}
            {state.reason !== "locked" && revealable && (
              <button type="button" className="ofl-visual-form-action" onClick={() => onReveal(state.node)}>
                {editorMessage("visual.typst.forms.editInSource")}
              </button>
            )}
          </div>
        )}
        {missing && <div className="ofl-visual-form-hint ofl-visual-form-missing">{editorMessage("visual.typst.forms.missing")}</div>}
        {fallback && (
          <div className="ofl-visual-form-hint">{editorMessage("visual.typst.forms.defaultValue", { value: fallback })}</div>
        )}
        {field.help && <div className="ofl-visual-form-hint">{field.help}</div>}
        {problem === "refused" && (
          <output className="ofl-visual-form-problem">
            {editorMessage("visual.typst.forms.refused")}
            {revealable && (
              <button type="button" className="ofl-visual-form-action" onClick={() => onReveal(callRange)}>
                {editorMessage("visual.typst.forms.addInSource")}
              </button>
            )}
          </output>
        )}
        {problem && problem !== "refused" && (
          <output className="ofl-visual-form-problem">{problemMessage(problem, field)}</output>
        )}
      </div>
      <div className="ofl-visual-form-actions">
        {canClear(field, state) && !readOnly && !(kind.type === "image" && !kind.multiple) && (
          <button
            type="button"
            className="ofl-visual-form-action"
            onClick={() =>
              void commit({ clear: true }).then((result) => {
                setProblem(problemFor(result));
                if (result.ok) document.getElementById(id)?.focus({ preventScroll: true });
              })
            }
          >
            {editorMessage("visual.typst.forms.clear")}
          </button>
        )}
      </div>
    </div>
  );
};

function fieldKey(field: TypstFormField): string {
  return "named" in field.arg ? `n:${field.arg.named}` : `p:${field.arg.positional}`;
}

export const FormFields: FC<FormFieldsProps> = ({ model, drafts, readOnly, images = null, onCommit, onReveal, onHistory }) => (
  <div className="ofl-visual-form-fields">
    {model.definition.fields.map((field, index) => (
      <FieldRow
        key={fieldKey(field)}
        field={field}
        state={model.fields[index]}
        readOnly={readOnly}
        drafts={drafts}
        callRange={model.range}
        images={images}
        commit={(edit) => onCommit(index, edit)}
        onReveal={onReveal}
        onHistory={onHistory}
      />
    ))}
  </div>
);
