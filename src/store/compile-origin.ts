import type { CompileOrigin } from "@/store/compile";

let running: CompileOrigin | null = null;

export function runningCompileOrigin(): CompileOrigin | null {
  return running;
}

export function setRunningCompileOrigin(origin: CompileOrigin | null): void {
  running = origin;
}
