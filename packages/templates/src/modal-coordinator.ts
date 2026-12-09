interface ModalRegistration {
  id: symbol;
  restore: HTMLElement[];
}

export function visibleFocusable(elements: HTMLElement[]): HTMLElement[] {
  return elements.filter((element) => {
    if (element.hidden || element.closest('[hidden], [aria-hidden="true"]')) return false;
    if (typeof window === "undefined") return true;
    let current: HTMLElement | null = element;
    while (current) {
      const style = window.getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden") return false;
      current = current.parentElement;
    }
    return true;
  });
}

export class ModalCoordinator {
  private readonly stack: ModalRegistration[] = [];
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  add(opener: HTMLElement | null): symbol {
    const id = Symbol("modal");
    this.stack.push({ id, restore: opener ? [opener] : [] });
    this.changed();
    return id;
  }

  isTop(id: symbol): boolean {
    return this.stack.at(-1)?.id === id;
  }

  remove(id: symbol): HTMLElement | null {
    const index = this.stack.findIndex((entry) => entry.id === id);
    if (index < 0) return null;
    const wasTop = index === this.stack.length - 1;
    const [removed] = this.stack.splice(index, 1);
    this.changed();
    if (!wasTop) {
      const above = this.stack[index];
      if (above) above.restore.push(...removed.restore);
      return null;
    }
    return removed.restore.find((element) => element.isConnected) ?? null;
  }

  size(): number {
    return this.stack.length;
  }
}

const key = Symbol.for("oleafly.modal-coordinator");
const shared = globalThis as typeof globalThis & { [key]?: ModalCoordinator };
export const modalCoordinator = shared[key] ??= new ModalCoordinator();
