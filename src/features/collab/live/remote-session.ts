import type { DocumentSession, LocalOrigin, RemoteChange, Utf16Edit } from "@oleafly/editor/document-session";
import type { CollabChangeOrigin, CollabDocMessage, CollabDocOpened, CollabTextOperation } from "@/lib/tauri";
import { diffOperation, editsFromOperation, OtError, operationFromEdits, TextOperation } from "./ot";

export interface RemoteSessionTransport {
  open(path: string, onMessage: (message: CollabDocMessage) => void): Promise<CollabDocOpened | null>;
  change(fileId: string, rev: number, op: CollabTextOperation, origin?: CollabChangeOrigin): Promise<void> | void;
  close(fileId: string, session: number): Promise<void> | void;
}

export type RemoteSessionPhase = "opening" | "open" | "detached" | "closed";

export type DiscardReason = "read_only" | "refused";

const CONFIRMED_STEPS = 64;

export interface RemoteSessionOptions {
  transport: RemoteSessionTransport;
  readOnly?: () => boolean;
  onText?: (text: string) => void;
  onDiscarded?: (reason: DiscardReason) => void;
}

interface Channel {
  fileId: string;
  token: number;
}

interface Unit {
  operation: TextOperation;
  origin?: LocalOrigin;
}

const KEPT = ["assistant", "undo"] as const;

function merged(units: readonly Unit[]): Unit | null {
  let operation: TextOperation | null = null;
  for (const unit of units) operation = operation ? operation.compose(unit.operation) : unit.operation;
  if (!operation) return null;
  return { operation, origin: KEPT.find((origin) => units.some((unit) => unit.origin === origin)) };
}

export class RemoteDocumentSession implements DocumentSession {
  private place: string;
  private content: string;
  private localVersion = 0;
  private serverRev = 0;
  private channel: Channel | null = null;
  private confirmedText: string;
  private confirmedSince: TextOperation | null = null;
  private base: string;
  private pending: Unit | null = null;
  private outstanding: Unit | null = null;
  private buffer: Unit[] = [];
  private resent = false;
  private holding = false;
  private generation = 0;
  private current: RemoteSessionPhase = "opening";
  private detachReason: string | null = null;
  private readonly listeners = new Set<(change: RemoteChange) => void>();
  private readonly localListeners = new Set<(change: RemoteChange) => void>();
  private readonly moveListeners = new Set<(path: string) => void>();
  private readonly phaseListeners = new Set<(phase: RemoteSessionPhase) => void>();
  private waiters: (() => void)[] = [];
  private readonly options: RemoteSessionOptions;

  constructor(path: string, text: string, options: RemoteSessionOptions) {
    this.place = path;
    this.content = text;
    this.confirmedText = text;
    this.base = text;
    this.options = options;
  }

  get path(): string {
    return this.place;
  }

  moveTo(path: string): void {
    if (path === this.place) return;
    this.place = path;
    for (const listener of Array.from(this.moveListeners)) listener(path);
  }

  subscribeMove(listener: (path: string) => void): () => void {
    this.moveListeners.add(listener);
    return () => {
      this.moveListeners.delete(listener);
    };
  }

  get phase(): RemoteSessionPhase {
    return this.current;
  }

  subscribePhase(listener: (phase: RemoteSessionPhase) => void): () => void {
    this.phaseListeners.add(listener);
    return () => {
      this.phaseListeners.delete(listener);
    };
  }

  get readOnly(): boolean {
    return this.current === "detached" || this.current === "closed" || (this.options.readOnly?.() ?? false);
  }

  get synchronized(): boolean {
    return this.pending === null && this.outstanding === null && this.buffer.length === 0;
  }

  get unconfirmed(): boolean {
    return !this.synchronized;
  }

  confirmed(): string {
    if (this.confirmedSince) {
      this.confirmedText = this.confirmedSince.apply(this.confirmedText);
      this.confirmedSince = null;
    }
    return this.confirmedText;
  }

  get revision(): number {
    return this.serverRev;
  }

  version(): number {
    return this.localVersion;
  }

  text(): string {
    return this.content;
  }

  subscribe(listener: (change: RemoteChange) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeLocal(listener: (change: RemoteChange) => void): () => void {
    this.localListeners.add(listener);
    return () => {
      this.localListeners.delete(listener);
    };
  }

  applyLocal(edits: Utf16Edit[], baseVersion: number, origin?: LocalOrigin): void {
    if (this.readOnly) throw new Error(`${this.path} is read-only.`);
    if (baseVersion !== this.localVersion) {
      throw new Error(
        `Edits to ${this.path} are based on version ${baseVersion}, but the document is at version ${this.localVersion}.`,
      );
    }
    if (edits.length === 0) return;
    const operation = operationFromEdits(this.content, edits);
    if (operation.isNoop()) return;
    this.content = operation.apply(this.content);
    this.localVersion += 1;
    this.options.onText?.(this.content);
    if (this.current === "opening") {
      this.pending = merged(this.pending ? [this.pending, { operation, origin }] : [{ operation, origin }]);
    } else if (this.outstanding === null && !this.holding) {
      this.outstanding = { operation, origin };
      this.send(this.outstanding);
    } else {
      this.hold({ operation, origin });
    }
    const change: RemoteChange = { edits, version: this.localVersion };
    for (const listener of Array.from(this.localListeners)) listener(change);
  }

  private hold(unit: Unit): void {
    const last = this.buffer.at(-1);
    if (last && last.origin === undefined && unit.origin === undefined) {
      this.buffer[this.buffer.length - 1] = { operation: last.operation.compose(unit.operation) };
    } else {
      this.buffer.push(unit);
    }
  }

  holdLocal(): void {
    this.holding = true;
  }

  releaseLocal(): void {
    if (!this.holding) return;
    this.holding = false;
    if (this.current !== "open" || this.outstanding !== null) return;
    const next = this.buffer.shift();
    if (!next) return;
    this.outstanding = next;
    this.send(next);
  }

  async open(): Promise<void> {
    if (this.current === "closed") return;
    const generation = ++this.generation;
    if (this.current !== "opening") this.keepUnsent();
    this.channel = null;
    this.setPhase("opening");
    const queued: CollabDocMessage[] = [];
    let ready = false;
    const onMessage = (message: CollabDocMessage) => {
      if (generation !== this.generation) return;
      if (ready) this.receive(message);
      else queued.push(message);
    };
    let opened: CollabDocOpened | null;
    try {
      opened = await this.options.transport.open(this.path, onMessage);
    } catch {
      opened = null;
    }
    if (generation !== this.generation) {
      if (opened) this.closeChannel({ fileId: opened.file_id, token: opened.session });
      return;
    }
    if (!opened) {
      this.setPhase("detached");
      this.settle();
      return;
    }
    this.channel = { fileId: opened.file_id, token: opened.session };
    this.serverRev = opened.rev;
    this.join(opened.text);
    ready = true;
    this.setPhase("open");
    for (const message of queued) {
      if (generation !== this.generation) return;
      if (message.kind === "detached" || message.rev > opened.rev) this.receive(message);
    }
    this.settle();
  }

  close(): void {
    if (this.current === "closed") return;
    this.generation += 1;
    const channel = this.channel;
    this.channel = null;
    this.pending = null;
    this.outstanding = null;
    this.buffer = [];
    this.setPhase("closed");
    if (channel) this.closeChannel(channel);
    this.settle();
  }

  private get confirming(): boolean {
    return (this.current === "open" || this.current === "opening") && !this.synchronized;
  }

  settled(): Promise<void> {
    if (!this.confirming) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private unsent(): Unit | null {
    return merged(this.outstanding ? [this.outstanding, ...this.buffer] : this.buffer);
  }

  private keepUnsent(): void {
    if (this.pending && this.outstanding === null && this.buffer.length === 0) return;
    let base = this.content;
    let pending: Unit | null = null;
    let lost = false;
    try {
      base = this.confirmed();
      pending = this.unsent();
    } catch {
      this.setConfirmed(this.content);
      base = this.content;
      lost = true;
    }
    this.base = base;
    this.pending = pending;
    this.outstanding = null;
    this.buffer = [];
    if (lost) this.options.onDiscarded?.("refused");
  }

  private join(serverText: string): void {
    const pending = this.pending;
    this.pending = null;
    this.setConfirmed(serverText);
    if (pending && this.rebase(pending, serverText)) return;
    this.applyRemote(diffOperation(this.content, serverText));
    if (pending && !pending.operation.isNoop()) this.options.onDiscarded?.("refused");
  }

  private rebase({ operation: pending, origin }: Unit, serverText: string): boolean {
    let mine: TextOperation;
    let theirs: TextOperation;
    try {
      if (pending.baseLength !== this.base.length || pending.targetLength !== this.content.length) return false;
      [mine, theirs] = TextOperation.transform(pending, diffOperation(this.base, serverText));
      this.applyRemote(theirs);
    } catch {
      return false;
    }
    if (!mine.isNoop()) this.queue({ operation: mine, origin });
    return true;
  }

  private queue(unit: Unit): void {
    if (this.holding) {
      this.hold(unit);
      return;
    }
    this.outstanding = unit;
    this.send(unit);
  }

  private receive(message: CollabDocMessage): void {
    try {
      if (message.kind === "ack") this.acknowledge(message.rev, message.length);
      else if (message.kind === "remote") this.remote(message.rev, message.op, message.length);
      else if (message.kind === "detached") this.detached(message.reason);
      else this.reset(message.rev, message.text);
    } catch {
      this.resync();
    }
  }

  private detached(reason: string): void {
    this.detachReason = reason;
    this.setPhase("detached");
    this.settle();
  }

  get detachedBecause(): string | null {
    return this.detachReason;
  }

  private acknowledge(rev: number, length: number): void {
    const acked = this.outstanding?.operation;
    if (!acked) {
      this.resync();
      return;
    }
    if (acked.baseLength !== this.confirmedLength()) throw new OtError("length_mismatch");
    this.serverRev = rev;
    this.resent = false;
    this.outstanding = this.holding ? null : (this.buffer.shift() ?? null);
    this.confirm(acked);
    if (!this.checkLength(length)) return;
    if (this.outstanding) {
      this.send(this.outstanding);
      return;
    }
    this.settle();
  }

  private remote(rev: number, wire: CollabTextOperation, length: number): void {
    const server = TextOperation.fromWire(wire);
    if (server.baseLength !== this.confirmedLength()) throw new OtError("length_mismatch");
    let operation = server;
    const moved = (this.outstanding ? [this.outstanding, ...this.buffer] : this.buffer).map((unit) => {
      const [mine, theirs] = TextOperation.transform(unit.operation, operation);
      operation = theirs;
      return { ...unit, operation: mine };
    });
    const next = operation.apply(this.content);
    if (this.outstanding) this.outstanding = moved.shift() ?? null;
    this.buffer = moved;
    this.serverRev = rev;
    this.publish(next, operation);
    this.confirm(server);
    this.checkLength(length);
  }

  private reset(rev: number, text: string): void {
    const unsent = this.unsent();
    let discarded: DiscardReason | null = null;
    if (unsent) discarded = this.readOnly ? "read_only" : this.resent ? "refused" : null;
    const moved =
      unsent && !discarded ? TextOperation.transform(unsent.operation, diffOperation(this.confirmed(), text)) : null;
    this.serverRev = rev;
    this.setConfirmed(text);
    this.outstanding = null;
    this.buffer = [];
    if (!moved) {
      this.resent = false;
      this.applyRemote(diffOperation(this.content, text));
      if (discarded) this.options.onDiscarded?.(discarded);
      this.settle();
      return;
    }
    const [mine, theirs] = moved;
    this.applyRemote(theirs);
    if (mine.isNoop()) {
      this.resent = false;
      this.settle();
      return;
    }
    this.resent = !this.holding;
    this.queue({ operation: mine, origin: unsent?.origin });
  }

  private checkLength(length: number): boolean {
    if (this.confirmedLength() === length) return true;
    this.resync();
    return false;
  }

  private confirmedLength(): number {
    return this.confirmedSince ? this.confirmedSince.targetLength : this.confirmedText.length;
  }

  private setConfirmed(text: string): void {
    this.confirmedText = text;
    this.confirmedSince = null;
  }

  private confirm(operation: TextOperation): void {
    if (this.synchronized) {
      this.setConfirmed(this.content);
      return;
    }
    const since = this.confirmedSince ? this.confirmedSince.compose(operation) : operation;
    if (since.size <= CONFIRMED_STEPS) {
      this.confirmedSince = since;
      return;
    }
    this.confirmedText = since.apply(this.confirmedText);
    this.confirmedSince = null;
  }

  private applyRemote(operation: TextOperation): void {
    if (operation.isNoop()) return;
    this.publish(operation.apply(this.content), operation);
  }

  private publish(next: string, operation: TextOperation): void {
    if (operation.isNoop()) return;
    const edits = editsFromOperation(operation);
    this.content = next;
    this.localVersion += 1;
    const change: RemoteChange = { edits, version: this.localVersion };
    for (const listener of Array.from(this.listeners)) listener(change);
    this.options.onText?.(this.content);
  }

  private send(unit: Unit): void {
    const channel = this.channel;
    if (!channel) return;
    const generation = this.generation;
    try {
      const wire = unit.operation.toWire();
      void Promise.resolve(this.options.transport.change(channel.fileId, this.serverRev, wire, unit.origin)).catch(
        () => {
          if (generation === this.generation) this.resync();
        },
      );
    } catch {
      this.resync();
    }
  }

  private resync(): void {
    if (this.current === "closed") return;
    const channel = this.channel;
    this.channel = null;
    if (channel) this.closeChannel(channel);
    void this.open();
  }

  private closeChannel(channel: Channel): void {
    try {
      void Promise.resolve(this.options.transport.close(channel.fileId, channel.token)).catch(() => {});
    } catch {
      return;
    }
  }

  private setPhase(phase: RemoteSessionPhase): void {
    if (this.current === phase) return;
    this.current = phase;
    for (const listener of Array.from(this.phaseListeners)) listener(phase);
  }

  private settle(): void {
    if (this.confirming) return;
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolve of waiters) resolve();
  }
}
