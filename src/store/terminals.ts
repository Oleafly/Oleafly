import { create } from "zustand";
import { i18n } from "@/i18n";
import type { TerminalCommand } from "@/lib/terminal-quote";

export const TERMINAL_LIMIT = 10;
export function terminalLimitMessage(): string {
  return i18n.t(($) => $.workspace.terminal.limitReached);
}
export const TERMINAL_TITLE_MAX_LENGTH = 40;

const TITLES_KEY_PREFIX = "oleafly.terminal.titles.";

export const TERMINAL_COLOR_KEYS = [
  "blue",
  "cream",
  "peach",
  "rose",
  "pink",
  "lilac",
  "sky",
  "aqua",
  "cyan",
  "mint",
  "spring",
] as const;

export type TerminalColorKey = (typeof TERMINAL_COLOR_KEYS)[number];

export function isTerminalColorKey(value: unknown): value is TerminalColorKey {
  return typeof value === "string" && (TERMINAL_COLOR_KEYS as readonly string[]).includes(value);
}

export type TerminalColor = TerminalColorKey | `#${string}`;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function isTerminalColor(value: unknown): value is TerminalColor {
  return isTerminalColorKey(value) || (typeof value === "string" && HEX_COLOR.test(value));
}

export interface TypedInput {
  text: string;
  seq: number;
}

export interface TerminalTab {
  id: string;
  index: number;
  title: string;
  color: TerminalColor | null;
  autoStart: boolean;
  typed?: TypedInput;
  cwd?: string;
  env?: Record<string, string>;
  launch?: TerminalCommand;
  bell: boolean;
  oscTitle: string | null;
  sessionId?: string;
  busy?: boolean;
  program?: string | null;
}

export interface AdoptedTerminal {
  id: string;
  slot: number;
  busy: boolean;
  program: string | null;
}

export interface AddTerminalOptions {
  title?: string;
  cwd?: string;
  env?: Record<string, string>;
  launch?: TerminalCommand;
}

export interface TerminalSlot {
  title?: string;
  color?: TerminalColor;
}

interface TerminalsState {
  projectId: string | null;
  tabs: TerminalTab[];
  activeId: string | null;
  counters: Record<string, number>;
  adopting: boolean;
  setProject: (projectId: string | null, adopt?: boolean) => void;
  adoptTerminals: (projectId: string, sessions: readonly AdoptedTerminal[], activeSlot: number | null) => void;
  setTerminalActivity: (id: string, busy: boolean, program: string | null) => void;
  addTerminal: (options?: AddTerminalOptions) => TerminalTab | null;
  typeInTerminal: (id: string, text: string) => void;
  clearTyped: (id: string, seq: number) => void;
  activateTerminal: (id: string) => void;
  markTerminalBell: (id: string) => void;
  clearTerminalBell: (id: string) => void;
  setTerminalOscTitle: (id: string, title: string) => void;
}

let tabSeq = 0;
let typedSeq = 0;

export function defaultTerminalTitle(index: number): string {
  return i18n.t(($) => $.core.terminal.defaultTitle, { index });
}

export function terminalTitlesKey(projectId: string): string {
  return `${TITLES_KEY_PREFIX}${projectId}`;
}

function readSlot(value: unknown): TerminalSlot | null {
  if (typeof value === "string") return value.trim() ? { title: value } : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const slot: TerminalSlot = {};
  if (typeof record.title === "string" && record.title.trim()) slot.title = record.title;
  if (isTerminalColor(record.color)) slot.color = record.color;
  return slot.title || slot.color ? slot : null;
}

export function readTerminalSlots(projectId: string): Record<string, TerminalSlot> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(terminalTitlesKey(projectId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const slots: Record<string, TerminalSlot> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const slot = readSlot(value);
      if (slot) slots[key] = slot;
    }
    return slots;
  } catch {
    return {};
  }
}

export function normalizeTerminalTitle(raw: string, index: number): string {
  const trimmed = raw.trim().slice(0, TERMINAL_TITLE_MAX_LENGTH).trim();
  return trimmed || defaultTerminalTitle(index);
}

function makeTab(projectId: string, index: number, autoStart: boolean): TerminalTab {
  tabSeq += 1;
  const slot = readTerminalSlots(projectId)[String(index)];
  return {
    id: `terminal-${tabSeq}`,
    index,
    title: slot?.title ? normalizeTerminalTitle(slot.title, index) : defaultTerminalTitle(index),
    color: slot?.color ?? null,
    autoStart,
    bell: false,
    oscTitle: null,
  };
}

function withLaunch(tab: TerminalTab, options: AddTerminalOptions | undefined): TerminalTab {
  if (!options) return tab;
  const next: TerminalTab = { ...tab };
  if (options.title?.trim()) next.title = normalizeTerminalTitle(options.title, tab.index);
  if (options.cwd !== undefined) next.cwd = options.cwd;
  if (options.env) next.env = { ...options.env };
  if (options.launch) next.launch = { command: options.launch.command, args: [...options.launch.args] };
  return next;
}

export const useTerminalsStore = create<TerminalsState>((set, get) => ({
  projectId: null,
  tabs: [],
  activeId: null,
  counters: {},
  adopting: false,
  setProject: (projectId, adopt = false) => {
    const state = get();
    if (state.projectId === projectId) return;
    if (!projectId || adopt) {
      set({ projectId, tabs: [], activeId: null, adopting: Boolean(projectId) });
      return;
    }
    const index = (state.counters[projectId] ?? 0) + 1;
    const tab = makeTab(projectId, index, false);
    set({
      projectId,
      tabs: [tab],
      activeId: tab.id,
      adopting: false,
      counters: { ...state.counters, [projectId]: index },
    });
  },
  adoptTerminals: (projectId, sessions, activeSlot) => {
    const state = get();
    if (state.projectId !== projectId || !state.adopting) return;
    let highest = Math.max(state.counters[projectId] ?? 0, ...sessions.map((session) => session.slot));
    const used = new Set<number>();
    const adopted = sessions.map((session) => {
      const slot = session.slot > 0 && !used.has(session.slot) ? session.slot : ++highest;
      used.add(slot);
      return { ...makeTab(projectId, slot, true), sessionId: session.id, busy: session.busy, program: session.program };
    });
    const added = state.tabs.map((tab) => {
      if (!used.has(tab.index)) {
        used.add(tab.index);
        return tab;
      }
      highest += 1;
      used.add(highest);
      const title = tab.title === defaultTerminalTitle(tab.index) ? defaultTerminalTitle(highest) : tab.title;
      return { ...tab, index: highest, title };
    });
    const tabs = [...adopted, ...added];
    if (tabs.length === 0) highest += 1;
    const first = tabs[0] ?? makeTab(projectId, highest, false);
    const active =
      state.tabs.find((tab) => tab.id === state.activeId) ?? adopted.find((tab) => tab.index === activeSlot) ?? first;
    set({
      tabs: tabs.length > 0 ? tabs : [first],
      activeId: active.id,
      adopting: false,
      counters: { ...state.counters, [projectId]: highest },
    });
  },
  setTerminalActivity: (id, busy, program) => {
    const state = get();
    if (!state.tabs.some((tab) => tab.id === id && (tab.busy !== busy || tab.program !== program))) return;
    set({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, busy, program } : tab)) });
  },
  addTerminal: (options) => {
    const state = get();
    const projectId = state.projectId;
    if (!projectId) return null;
    if (state.tabs.length >= TERMINAL_LIMIT) return null;
    const index = (state.counters[projectId] ?? 0) + 1;
    const tab = withLaunch(makeTab(projectId, index, true), options);
    set({
      tabs: [...state.tabs, tab],
      activeId: tab.id,
      counters: { ...state.counters, [projectId]: index },
    });
    return tab;
  },
  typeInTerminal: (id, text) => {
    typedSeq += 1;
    const typed = { text, seq: typedSeq };
    set((state) => ({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, typed } : tab)) }));
  },
  clearTyped: (id, seq) => {
    const state = get();
    if (!state.tabs.some((tab) => tab.id === id && tab.typed?.seq === seq)) return;
    set({ tabs: state.tabs.map((tab) => (tab.id === id && tab.typed?.seq === seq ? { ...tab, typed: undefined } : tab)) });
  },
  activateTerminal: (id) => {
    const state = get();
    if (state.activeId === id || !state.tabs.some((tab) => tab.id === id)) return;
    set({ activeId: id });
  },
  markTerminalBell: (id) => {
    const state = get();
    if (!state.tabs.some((tab) => tab.id === id && !tab.bell)) return;
    set({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, bell: true } : tab)) });
  },
  clearTerminalBell: (id) => {
    const state = get();
    if (!state.tabs.some((tab) => tab.id === id && tab.bell)) return;
    set({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, bell: false } : tab)) });
  },
  setTerminalOscTitle: (id, title) => {
    const state = get();
    const oscTitle = title.trim() === "" ? null : title;
    if (!state.tabs.some((tab) => tab.id === id && tab.oscTitle !== oscTitle)) return;
    set({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, oscTitle } : tab)) });
  },
}));
