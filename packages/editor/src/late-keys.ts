export const LATE_KEYS_SETTLE_MS = 150;
export const LATE_KEYS_LIMIT_MS = 2_000;

const MODIFIERS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "Fn", "OS"]);

export interface PastedData {
  text: string;
  html: string;
}

export interface PasteRepair {
  rewind(): boolean;
  replay(): void;
}

interface OpenPaste {
  time: number;
  repair: PasteRepair;
  rewound: boolean;
}

export function pastedData(data: DataTransfer | null): PastedData | null {
  if (!data || data.files.length > 0) return null;
  const text = data.getData("text/plain");
  const html = data.getData("text/html");
  return text || html ? { text, html } : null;
}

function keyOf(event: KeyboardEvent): string {
  return event.code || event.key;
}

function pressedBefore(event: KeyboardEvent, time: number): boolean {
  return event.timeStamp > 0 && event.timeStamp < time && time - event.timeStamp < LATE_KEYS_LIMIT_MS;
}

export class LateKeys {
  private open: OpenPaste | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly down = new Set<string>();

  pasted(time: number, repair: PasteRepair): void {
    this.settle();
    this.open = { time, repair, rewound: false };
  }

  keyDown(event: KeyboardEvent): void {
    this.down.add(keyOf(event));
    const open = this.open;
    if (!open) return;
    if (!pressedBefore(event, open.time)) {
      this.settle();
      return;
    }
    if (!open.rewound && !MODIFIERS.has(event.key)) {
      if (!open.repair.rewind()) {
        this.forget();
        return;
      }
      open.rewound = true;
    }
    this.settleSoon();
  }

  keyUp(event: KeyboardEvent): void {
    const seen = this.down.delete(keyOf(event));
    if (this.open && !seen) this.settle();
  }

  blur(): void {
    this.down.clear();
    this.settle();
  }

  settle(): void {
    const open = this.open;
    this.forget();
    if (open?.rewound) open.repair.replay();
  }

  forget(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.open = null;
  }

  private settleSoon(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.settle(), LATE_KEYS_SETTLE_MS);
  }
}
