import { carriesFiles } from "@/lib/external-drop-guard";
import { isNativeFileDrop } from "@/lib/native-drop";
import { trimTrailingSeparators } from "@/lib/path-utils";
import type { TerminalPlatform } from "@/lib/terminal-keys";
import {
  hasControlCharacters,
  quoteShellArg,
  relativeTerminalPath,
  shellFilePath,
  terminalPathArg,
  type TerminalShellKind,
} from "@/lib/terminal-quote";
import { carriesTreePath } from "@/lib/tree-drag";

export interface TerminalDrop {
  kind: "tree" | "absolute";
  paths: string[];
}

export interface TerminalDropTarget {
  shell: TerminalShellKind;
  platform: TerminalPlatform;
  wsl: boolean;
  startFolder: string;
  root: string | null;
}

export function canDropOnTerminal(transfer: DataTransfer | null | undefined): boolean {
  return carriesTreePath(transfer) || carriesFiles(transfer) || isNativeFileDrop(transfer);
}

export function refusedDropPaths(drop: TerminalDrop): string[] {
  return drop.paths.filter(hasControlCharacters);
}

function dropWord(kind: TerminalDrop["kind"], path: string, target: TerminalDropTarget): string {
  const { shell, platform, wsl, startFolder, root } = target;
  if (kind === "absolute") {
    const shellPath = shellFilePath(path, platform, wsl);
    return shellPath === null ? quoteShellArg(shell, path) : terminalPathArg(shell, platform, shellPath);
  }
  const absolute = root === null ? null : shellFilePath(`${trimTrailingSeparators(root)}/${path}`, platform, wsl);
  return terminalPathArg(shell, platform, absolute ?? relativeTerminalPath(startFolder, path));
}

export function terminalDropText(drop: TerminalDrop, target: TerminalDropTarget): string {
  const words = drop.paths
    .filter((path) => !hasControlCharacters(path))
    .map((path) => dropWord(drop.kind, path, target));
  return words.length > 0 ? `${words.join(" ")} ` : "";
}
