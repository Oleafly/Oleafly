import {
  createContext,
  type FC,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { editorMessage } from "../../../messages";
import type { VisualImage } from "../../types";
import type { CommitResult } from "./commit";
import { type FormImage, type ImageTile, matchTiles, moveItem, newFormImage, newTile, withFile } from "./images";

export interface FormImagePort {
  resolve(path: string): Promise<VisualImage | null>;
  pick?(options: { readonly limit: number | null }): Promise<readonly string[]>;
}

export const FormPicking = createContext<((picking: boolean) => void) | null>(null);

const DRAG_DISTANCE = 4;

export function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

const Preview: FC<{ readonly path: string; readonly port: FormImagePort | null }> = ({ path, port }) => {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    const show = (image: VisualImage | null) => {
      if (active) setUrl(image && image.kind !== "pdf" ? image.url : null);
    };
    setUrl(undefined);
    if (port) port.resolve(path).then(show, () => show(null));
    else show(null);
    return () => {
      active = false;
    };
  }, [path, port]);
  if (url) return <img className="ofl-visual-form-image" src={url} alt="" draggable={false} />;
  return (
    <span className="ofl-visual-form-image ofl-visual-form-image-missing">
      {url === null ? editorMessage("visual.typst.forms.noPreview") : null}
    </span>
  );
};

const RemoveButton: FC<{ readonly path: string; onRemove(): void }> = ({ path, onRemove }) => {
  const label = editorMessage("visual.typst.forms.removeImage", { name: fileName(path) });
  return (
    <button type="button" className="ofl-visual-form-image-remove" aria-label={label} title={label} onClick={onRemove}>
      <svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true">
        <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </button>
  );
};

function usePicker(port: FormImagePort | null, limit: number | null, onPicked: (paths: readonly string[]) => void) {
  const [picking, setPicking] = useState(false);
  const latest = useRef(onPicked);
  latest.current = onPicked;
  const button = useRef<HTMLButtonElement>(null);
  const wasPicking = useRef(false);
  const onPicking = useContext(FormPicking);
  useEffect(() => {
    if (wasPicking.current && !picking) button.current?.focus({ preventScroll: true });
    wasPicking.current = picking;
  }, [picking]);
  const pick = port?.pick;
  if (!pick) return null;
  return {
    button,
    picking,
    open: () => {
      setPicking(true);
      onPicking?.(true);
      void pick({ limit })
        .then((paths) => {
          if (paths.length > 0) latest.current(paths);
        })
        .finally(() => {
          setPicking(false);
          onPicking?.(false);
        });
    },
  };
}

export type DetailsRenderer = (details: {
  readonly key: string;
  readonly name: string;
  readonly image: FormImage;
  update(change: (image: FormImage) => FormImage): Promise<CommitResult>;
}) => ReactNode;

interface ImageControlProps {
  readonly id: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly port: FormImagePort | null;
}

export const ImageControl: FC<
  ImageControlProps & {
    readonly image: FormImage | null;
    readonly removable: boolean;
    readonly details: DetailsRenderer;
    onChange(image: FormImage | null): Promise<CommitResult>;
  }
> = ({ id, label, image, removable, disabled, port, details, onChange }) => {
  const latest = useRef(image);
  latest.current = image;
  const picker = usePicker(port, 1, ([path]) => void onChange(image ? withFile(image, path) : newFormImage(path)));
  const action = editorMessage(image ? "visual.typst.forms.replaceImage" : "visual.typst.forms.chooseImage");
  const remove = () => void onChange(null).then(() => picker?.button.current?.focus({ preventScroll: true }));
  return (
    <div className="ofl-visual-form-image-field">
    <div className="ofl-visual-form-images">
      {image && (
        <div className="ofl-visual-form-tile" title={image.path}>
          <Preview path={image.path} port={port} />
          {removable && !disabled && <RemoveButton path={image.path} onRemove={remove} />}
        </div>
      )}
      <div className="ofl-visual-form-image-side">
        {image && <span className="ofl-visual-form-image-name">{fileName(image.path)}</span>}
        {picker && (
          <button
            id={id}
            ref={picker.button}
            type="button"
            className="ofl-visual-form-action"
            aria-label={editorMessage("visual.typst.forms.chip", { label, summary: action })}
            disabled={disabled || picker.picking}
            onClick={picker.open}
          >
            {action}
          </button>
        )}
      </div>
    </div>
      {image &&
        details({
          key: "single",
          name: fileName(image.path),
          image,
          update: (change) => (latest.current ? onChange(change(latest.current)) : Promise.resolve({ ok: true })),
        })}
    </div>
  );
};

const ImageCount: FC<{ readonly current: number; readonly min: number | null; readonly max: number | null }> = ({ current, min, max }) => {
  if (min !== null && current < min) {
    return <span className="ofl-visual-form-missing">{editorMessage("visual.typst.forms.fewestImages", { min: String(min) })}</span>;
  }
  if (max === null) return null;
  if (current > max) {
    return <span className="ofl-visual-form-missing">{editorMessage("visual.typst.forms.mostImages", { max: String(max) })}</span>;
  }
  return <span className="ofl-visual-form-images-count">{editorMessage("visual.typst.forms.imageCount", { current: String(current), max: String(max) })}</span>;
};

interface Drag {
  readonly from: number;
  readonly to: number;
}

function nearestSlot(slots: readonly DOMRect[], x: number, y: number): number {
  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (const [index, slot] of slots.entries()) {
    const away = Math.hypot(slot.left + slot.width / 2 - x, slot.top + slot.height / 2 - y);
    if (away < distance) {
      best = index;
      distance = away;
    }
  }
  return best;
}

export const ImagesControl: FC<
  ImageControlProps & {
    readonly images: readonly FormImage[];
    readonly details: DetailsRenderer;
    readonly min: number | null;
    readonly max: number | null;
    onChange(images: readonly FormImage[]): Promise<CommitResult>;
    onRemoved(key: string): void;
  }
> = ({ id, label, images, disabled, port, details, min, max, onChange, onRemoved }) => {
  const list = useRef<HTMLUListElement>(null);
  const written = useRef<ReadonlySet<string>>(new Set());
  const latestRemoved = useRef(onRemoved);
  latestRemoved.current = onRemoved;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pending, setPending] = useState<{ base: readonly FormImage[]; next: readonly ImageTile[] } | null>(null);
  if (pending && pending.base !== images) setPending(null);
  const known = useRef<readonly ImageTile[]>([]);
  const tiles = useMemo(() => matchTiles(known.current, images), [images]);
  useEffect(() => {
    const keys = new Set(tiles.map((tile) => tile.key));
    for (const key of written.current) if (!keys.has(key)) latestRemoved.current(key);
    written.current = keys;
    known.current = tiles;
  }, [tiles]);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const current = pending?.base === images ? pending.next : tiles;
  const shown = drag ? moveItem(current, drag.from, drag.to) : current;

  const change = (next: readonly ImageTile[]) => {
    setPending({ base: images, next });
    known.current = next;
    return onChange(next.map((tile) => tile.image)).then((result) => {
      if (!result.ok) {
        setPending(null);
        known.current = tiles;
      }
      return result;
    });
  };
  const room = max === null ? null : Math.max(0, max - current.length);
  const picker = usePicker(port, room, (paths) => {
    const added = room === null ? paths : paths.slice(0, room);
    const next = [...current];
    for (const path of added) next.push(newTile(next, newFormImage(path)));
    if (added.length > 0) void change(next);
  });
  const latestChange = useRef(change);
  latestChange.current = change;
  const latestItems = useRef(current);
  latestItems.current = current;

  const onPointerDown = (event: ReactPointerEvent, from: number) => {
    if (disabled || event.button !== 0 || current.length < 2) return;
    const start = { x: event.clientX, y: event.clientY };
    const slots = Array.from(list.current?.children ?? [], (tile) => tile.getBoundingClientRect());
    const { key } = current[from];
    let to: number | null = null;
    const onMove = (move: PointerEvent) => {
      if (to === null && Math.hypot(move.clientX - start.x, move.clientY - start.y) < DRAG_DISTANCE) return;
      to = nearestSlot(slots, move.clientX, move.clientY);
      setDrag({ from, to });
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      stopDrag.current = null;
      setDrag(null);
    };
    const onUp = () => {
      stop();
      const items = latestItems.current;
      const at = items.findIndex((item) => item.key === key);
      if (to !== null && at >= 0 && to !== at) void latestChange.current(moveItem(items, at, to));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    stopDrag.current = stop;
  };

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined || disabled || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const to = index + step;
    if (to < 0 || to >= current.length) return;
    void change(moveItem(current, index, to)).then(() => {
      list.current?.children[to]?.querySelector("button")?.focus({ preventScroll: true });
    });
  };

  const remove = (index: number) => {
    void change(current.filter((_, at) => at !== index)).then(() => {
      const left = list.current?.children;
      const next = left?.[Math.min(index, left.length - 1)]?.querySelector("button") ?? picker?.button.current;
      next?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="ofl-visual-form-images">
      {shown.length > 0 && (
        <ul className="ofl-visual-form-tiles" ref={list}>
          {shown.map(({ key, image }, index) => (
            <li key={key} data-dragged={drag?.to === index ? "" : undefined}>
              <div className="ofl-visual-form-tile" title={image.path}>
                <button
                  type="button"
                  className="ofl-visual-form-tile-button"
                  aria-label={editorMessage("visual.typst.forms.moveImage", { name: fileName(image.path) })}
                  disabled={disabled}
                  onPointerDown={(event) => onPointerDown(event, index)}
                  onKeyDown={(event) => onKeyDown(event, index)}
                >
                  <Preview path={image.path} port={port} />
                </button>
                {!disabled && <RemoveButton path={image.path} onRemove={() => remove(index)} />}
              </div>
              {details({
                key,
                name: fileName(image.path),
                image,
                update: (change) =>
                  latestChange.current(latestItems.current.map((item) => (item.key === key ? { key, image: change(item.image) } : item))),
              })}
            </li>
          ))}
        </ul>
      )}
      <div className="ofl-visual-form-images-add">
        {picker && (
          <button
            id={id}
            ref={picker.button}
            type="button"
            className="ofl-visual-form-action"
            aria-label={editorMessage("visual.typst.forms.chip", { label, summary: editorMessage("visual.typst.forms.addImages") })}
            disabled={disabled || picker.picking || room === 0}
            onClick={picker.open}
          >
            {editorMessage("visual.typst.forms.addImages")}
          </button>
        )}
        <ImageCount current={current.length} min={min} max={max} />
      </div>
    </div>
  );
};
