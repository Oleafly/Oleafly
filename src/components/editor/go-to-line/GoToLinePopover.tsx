import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { EditorView } from "@codemirror/view";
import { AnchoredPopover } from "@/components/ui/anchored-popover";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { KbdShortcut } from "@/components/ui/kbd";
import { getEditorView, gotoLine } from "@/components/editor/cm/controller";
import { focusIsFree } from "@/lib/focus-free";
import { formatNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";
import { goToLineAnchor, useGoToLineStore } from "@/store/go-to-line";
import { parseLineTarget } from "./line-target";

const CORNER_INSET = 8;

function editorCorner(view: EditorView): DOMRect {
  const box = view.dom.getBoundingClientRect();
  return new DOMRect(box.left + CORNER_INSET, box.bottom - CORNER_INSET, 0, 0);
}

function closeGoToLine(open: boolean) {
  if (!open) useGoToLineStore.getState().close();
}

function keepFocusHere(event: Event) {
  event.preventDefault();
}

function GoToLineBox({ view }: Readonly<{ view: EditorView }>) {
  const { t } = useTranslation(["editor"]);
  const [anchor] = useState(() => goToLineAnchor() ?? (() => editorCorner(view)));
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const rangeId = useId();
  const label = t(($) => $.editor.statusLine.goToLine);

  useEffect(
    () => () => {
      if (view.dom.isConnected && focusIsFree()) view.focus();
    },
    [view],
  );

  const keepAnchorPress = (event: Event) => {
    if (anchor instanceof Element && event.target instanceof Node && anchor.contains(event.target)) event.preventDefault();
  };

  const submit = () => {
    const { state } = view;
    const target = parseLineTarget(value, state.doc.lineAt(state.selection.main.head).number, state.doc.lines);
    if (!target) {
      setInvalid(true);
      return;
    }
    useGoToLineStore.getState().close();
    gotoLine(target.line, target.column);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  return (
    <AnchoredPopover
      open
      onOpenChange={closeGoToLine}
      anchor={anchor}
      side="top"
      align="start"
      sideOffset={6}
      ariaLabel={label}
      className="w-64 p-2"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        input.current?.focus();
      }}
      onCloseAutoFocus={keepFocusHere}
      onInteractOutside={keepAnchorPress}
    >
      <p className="px-0.5 pb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
      <div className="relative">
        <Input
          {...LITERAL_INPUT}
          ref={input}
          autoComplete="off"
          aria-label={label}
          aria-describedby={rangeId}
          aria-invalid={invalid || undefined}
          placeholder={t(($) => $.editor.statusLine.goToLinePlaceholder)}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={onKeyDown}
          className={cn("h-8 pr-9", invalid && "border-destructive")}
        />
        <KbdShortcut aria-hidden keys="Enter" size="sm" className="absolute right-2 top-1/2 -translate-y-1/2" />
      </div>
      <p id={rangeId} className="px-0.5 pt-1.5 text-xs tabular-nums text-muted-foreground">
        {t(($) => $.editor.statusLine.goToLineRange, { first: formatNumber(1), last: formatNumber(view.state.doc.lines) })}
      </p>
    </AnchoredPopover>
  );
}

export function GoToLinePopover() {
  const [view] = useState(getEditorView);
  useEffect(() => {
    if (!view) useGoToLineStore.getState().close();
  }, [view]);
  return view ? <GoToLineBox view={view} /> : null;
}
