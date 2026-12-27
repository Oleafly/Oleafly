import {
  type FC,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { editorMessage } from "../../../messages";
import { FormPicking } from "./ImageControls";
import { FormSaves, historyCommand, imeKeyEvent, shortSummary } from "./FormFields";
import { FormBody, type FormHost, holdFormFocus, TypstFormWidget } from "./widget";

export function chipText(host: FormHost): string {
  const summary = shortSummary(host.model.summary);
  const label = host.model.definition.label;
  return summary ? editorMessage("visual.typst.forms.chip", { label, summary }) : label;
}

export interface Placement {
  readonly top: number;
  readonly left: number;
  readonly maxHeight: number;
}

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
}

const GAP = 6;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 520;

export function placementFor(
  chip: Box,
  panel: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): Placement {
  const below = viewport.height - chip.bottom - 2 * GAP;
  const above = chip.top - 2 * GAP;
  const flip = panel.height > below && above > below;
  const maxHeight = Math.min(MAX_HEIGHT, viewport.height * 0.7, Math.max(MIN_HEIGHT, flip ? above : below));
  const height = Math.min(panel.height, maxHeight);
  return {
    top: Math.max(GAP, flip ? chip.top - GAP - height : chip.bottom + GAP),
    left: Math.max(GAP, Math.min(chip.left, viewport.width - panel.width - GAP)),
    maxHeight,
  };
}

function guessPlacement(anchor: HTMLElement): Placement {
  const chip = anchor.getBoundingClientRect();
  return { top: chip.bottom + GAP, left: Math.max(GAP, chip.left), maxHeight: MAX_HEIGHT };
}

const FIRST_FIELD =
  ".ofl-visual-form-fields input:not(:disabled), .ofl-visual-form-fields select:not(:disabled), .ofl-visual-form-fields textarea:not(:disabled)";

function focusable(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>("input, select, textarea, button")).filter(
    (control) => !control.hasAttribute("disabled"),
  );
}

type CloseRequest = (refocusChip: boolean) => void;

const Popover: FC<{
  readonly host: FormHost;
  readonly anchor: HTMLElement;
  readonly closeRequest: RefObject<CloseRequest | null>;
  onClose(): void;
}> = ({ host, anchor, closeRequest, onClose }) => {
  const container = useMemo(() => {
    const element = document.createElement("div");
    element.className = host.view.themeClasses;
    element.dataset.oflVisualFormPopover = "";
    element.dataset.oflVisualForm = "";
    return element;
  }, [host.view]);
  const [placement, setPlacement] = useState<Placement>(() => guessPlacement(anchor));
  const [away, setAway] = useState(false);
  const panel = useRef<HTMLDialogElement>(null);
  const saves = useRef<Promise<boolean>[]>([]);
  const closing = useRef(false);
  const picking = useRef(false);
  const [behind, setBehind] = useState(false);
  const onPicking = useCallback((open: boolean) => {
    setBehind(open);
    if (open) picking.current = true;
    else setTimeout(() => (picking.current = false));
  }, []);
  const track = useCallback((save: Promise<boolean>) => {
    saves.current.push(save);
  }, []);

  const requestClose = useCallback(
    (refocusChip: boolean) => {
      if (closing.current) return;
      saves.current = [];
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && container.contains(focused)) focused.blur();
      const pending = saves.current;
      const close = () => {
        onClose();
        if (refocusChip) anchor.querySelector<HTMLElement>("button")?.focus();
      };
      if (pending.length === 0) {
        close();
        return;
      }
      closing.current = true;
      void Promise.all(pending).then((results) => {
        closing.current = false;
        if (results.every(Boolean)) close();
        else if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
      });
    },
    [anchor, container, onClose],
  );

  useLayoutEffect(() => {
    closeRequest.current = requestClose;
    return () => {
      closeRequest.current = null;
    };
  }, [closeRequest, requestClose]);

  useLayoutEffect(() => {
    document.body.appendChild(container);
    return () => container.remove();
  }, [container]);

  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      frame = 0;
      const node = panel.current;
      if (!node) return;
      const chip = anchor.getBoundingClientRect();
      const editor = host.view.scrollDOM.getBoundingClientRect();
      const gone = !anchor.isConnected || chip.bottom < editor.top || chip.top > editor.bottom;
      setAway(gone);
      if (gone) {
        requestClose(false);
        return;
      }
      setPlacement(
        placementFor(
          chip,
          { width: node.offsetWidth, height: node.scrollHeight },
          { width: window.innerWidth, height: window.innerHeight },
        ),
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    if (panel.current) observer?.observe(panel.current);
    observer?.observe(host.view.scrollDOM);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, [anchor, host.view, requestClose]);

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (picking.current || container.contains(target) || anchor.contains(target)) return;
      requestClose(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (picking.current || event.key !== "Escape" || event.defaultPrevented || imeKeyEvent(event)) return;
      const inside = container.contains(document.activeElement);
      if (inside) event.stopPropagation();
      requestClose(inside);
    };
    window.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor, container, requestClose]);

  useEffect(() => {
    const node = panel.current;
    (node?.querySelector<HTMLElement>(FIRST_FIELD) ?? node?.querySelector<HTMLElement>("button"))?.focus();
  }, []);

  const latestHost = useRef(host);
  latestHost.current = host;

  // Tab and Shift-Tab stay inside the popover, so focus can't wander off into the app behind it.
  // A history key a field didn't take, on a button for instance, undoes in the document. Both
  // listen on the portal's container, added after React's own listener there, so a key a field
  // already handled arrives marked.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const node = panel.current;
      const command = historyCommand(event);
      if (command) {
        if (event.defaultPrevented) return;
        event.preventDefault();
        latestHost.current.history(command);
        return;
      }
      if (event.key !== "Tab" || !node) return;
      const controls = focusable(node);
      if (controls.length === 0) return;
      const first = controls[0];
      const last = controls.at(-1) ?? first;
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
    };
    container.addEventListener("keydown", onKey);
    container.addEventListener("mousedown", holdFormFocus);
    return () => {
      container.removeEventListener("keydown", onKey);
      container.removeEventListener("mousedown", holdFormFocus);
    };
  }, [container]);

  const style = {
    top: placement.top,
    left: placement.left,
    maxHeight: placement.maxHeight,
    zIndex: behind ? 40 : undefined,
    visibility: away ? ("hidden" as const) : undefined,
  };
  return createPortal(
    <dialog
      ref={panel}
      className="ofl-visual-form-popover"
      open
      aria-label={host.model.definition.label}
      style={style}
    >
      <FormSaves.Provider value={track}>
        <FormPicking.Provider value={onPicking}>
          <FormBody host={host} />
        </FormPicking.Provider>
      </FormSaves.Provider>
    </dialog>,
    container,
  );
};

export interface FormChipProps {
  readonly host: FormHost;
  readonly anchor: HTMLElement;
}

export const FormChip: FC<FormChipProps> = ({ host, anchor }) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const closeRequest = useRef<CloseRequest | null>(null);
  const text = chipText(host);
  return (
    <>
      <button
        type="button"
        className="ofl-visual-form-chip-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={editorMessage("visual.typst.forms.open", { label: text })}
        onClick={() => {
          if (open) closeRequest.current?.(true);
          else setOpen(true);
        }}
      >
        {text}
      </button>
      {open && <Popover host={host} anchor={anchor} closeRequest={closeRequest} onClose={close} />}
    </>
  );
};

export class TypstFormChipWidget extends TypstFormWidget {
  protected readonly className = "ofl-visual-form-chip";

  protected get tagName(): string {
    return "span";
  }

  protected content(host: FormHost, element: HTMLElement): ReactNode {
    return <FormChip host={host} anchor={element} />;
  }
}
