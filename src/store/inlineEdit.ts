import { create } from "zustand";
import { isEffortLevel, type EffortLevel } from "@oleafly/ai-core";
import { readJson, readString, removeKey, writeJson, writeString } from "@/lib/local-storage";

export type Phase = "idle" | "prompting" | "streaming" | "reviewing" | "references" | "error" | "withdrawn";

export interface Session {
  phase: Phase;
  from: number;
  to: number;
  original: string;
  instruction: string;
  proposed: string;
  versions: string[];
  version: number;
  error?: string;
  autoRun?: boolean;
}

export interface InlineModel {
  readonly provider: string;
  readonly model: string;
}

const MODEL_KEY = "oleafly.inlineAi.model";
const EFFORT_KEY = "oleafly.inlineAi.effort";

function readModel(): InlineModel | null {
  return readJson<InlineModel | null>(MODEL_KEY, null, (value) => {
    if (!value || typeof value !== "object") return null;
    const { provider, model } = value as Record<string, unknown>;
    return typeof provider === "string" && typeof model === "string" && provider && model ? { provider, model } : null;
  });
}

export type InlineEffort = EffortLevel | "auto";

function readEffort(): InlineEffort | null {
  const value = readString(EFFORT_KEY);
  return value === "auto" || isEffortLevel(value) ? value : null;
}

interface InlineEditState {
  session: Session | null;
  model: InlineModel | null;
  effort: InlineEffort | null;
  setModel: (model: InlineModel) => void;
  setEffort: (effort: InlineEffort | null) => void;
  open: (r: {
    from: number;
    to: number;
    original: string;
    instruction?: string;
    autoRun?: boolean;
  }) => void;
  setInstruction: (s: string) => void;
  startStreaming: (original?: string) => void;
  appendProposed: (full: string) => void;
  finishReviewing: () => void;
  showVersion: (index: number) => void;
  findReferences: () => void;
  backToPrompt: () => void;
  fail: (msg: string) => void;
  relocate: (from: number, to: number) => void;
  withdraw: () => void;
  reset: () => void;
}

function active(session: Session | null): session is Session {
  return session !== null && session.phase !== "withdrawn";
}

export const useInlineEditStore = create<InlineEditState>((set) => ({
  session: null,
  model: readModel(),
  effort: readEffort(),
  setModel: (model) => {
    writeJson(MODEL_KEY, model);
    set({ model });
  },
  setEffort: (effort) => {
    if (effort) writeString(EFFORT_KEY, effort);
    else removeKey(EFFORT_KEY);
    set({ effort });
  },
  open: (r) =>
    set({
      session: {
        phase: "prompting",
        from: r.from,
        to: r.to,
        original: r.original,
        instruction: r.instruction ?? "",
        proposed: "",
        versions: [],
        version: 0,
        autoRun: r.autoRun ?? false,
      },
    }),
  setInstruction: (instruction) =>
    set((st) => (active(st.session) ? { session: { ...st.session, instruction } } : st)),
  startStreaming: (original) =>
    set((st) =>
      active(st.session)
        ? { session: { ...st.session, phase: "streaming", proposed: "", original: original ?? st.session.original } }
        : st,
    ),
  appendProposed: (full) =>
    set((st) => (active(st.session) ? { session: { ...st.session, proposed: full } } : st)),
  finishReviewing: () =>
    set((st) => {
      if (!active(st.session)) return st;
      const versions = [...st.session.versions, st.session.proposed];
      return { session: { ...st.session, phase: "reviewing", instruction: "", versions, version: versions.length - 1 } };
    }),
  showVersion: (index) =>
    set((st) => {
      if (!active(st.session) || st.session.phase !== "reviewing") return st;
      const proposed = st.session.versions[index];
      return proposed === undefined ? st : { session: { ...st.session, version: index, proposed } };
    }),
  findReferences: () =>
    set((st) => (active(st.session) ? { session: { ...st.session, phase: "references", autoRun: false } } : st)),
  backToPrompt: () =>
    set((st) => {
      if (!active(st.session)) return st;
      const proposed = st.session.versions[st.session.version];
      const phase = proposed === undefined ? "prompting" : "reviewing";
      return { session: { ...st.session, phase, proposed: proposed ?? "", error: undefined } };
    }),
  fail: (error) =>
    set((st) => (active(st.session) ? { session: { ...st.session, phase: "error", error } } : st)),
  relocate: (from, to) =>
    set((st) => (st.session ? { session: { ...st.session, from, to } } : st)),
  withdraw: () =>
    set((st) => (active(st.session) ? { session: { ...st.session, phase: "withdrawn" } } : st)),
  reset: () => set({ session: null }),
}));
