import { useLayoutEffect, useMemo, useState, type RefObject } from "react";

export type FollowMode = "following" | "released" | "anchored";

export interface FollowEngine {
  scrolled(): void;
  scrollToEnd(): void;
  followNewTurn(): void;
  holdAnchor(anchor: HTMLElement): boolean;
}

export interface FollowControl {
  readonly scrollRef: RefObject<HTMLElement | null>;
  mode: FollowMode;
  atEnd: boolean;
  working: boolean;
  engine: FollowEngine | null;
  update(mode: FollowMode, atEnd: boolean): void;
}

export interface ConversationFollow {
  readonly following: boolean;
  readonly released: boolean;
  readonly anchored: boolean;
  readonly atEnd: boolean;
  readonly onScroll: () => void;
  readonly scrollToEnd: () => void;
  readonly followNewTurn: () => void;
  readonly control: FollowControl;
}

interface FollowState {
  readonly key: unknown;
  readonly mode: FollowMode;
  readonly atEnd: boolean;
}

export function useConversationFollow(
  scrollRef: RefObject<HTMLElement | null>,
  { working, resetKey }: Readonly<{ working: boolean; resetKey: unknown }>,
): ConversationFollow {
  const [state, setState] = useState<FollowState>({ key: resetKey, mode: "following", atEnd: true });
  const [control] = useState<FollowControl>(() => ({
    scrollRef,
    mode: "following",
    atEnd: true,
    working,
    engine: null,
    update(mode, atEnd) {
      const end = mode === "following" || atEnd;
      control.mode = mode;
      control.atEnd = end;
      setState((current) => (current.mode === mode && current.atEnd === end ? current : { ...current, mode, atEnd: end }));
    },
  }));
  let current = state;
  if (state.key !== resetKey) {
    current = { key: resetKey, mode: "following", atEnd: true };
    setState(current);
  }

  useLayoutEffect(() => {
    control.working = working;
  });

  return useMemo(() => {
    const toEnd = (turn: boolean) => {
      const engine = control.engine;
      if (engine) {
        if (turn) engine.followNewTurn();
        else engine.scrollToEnd();
        return;
      }
      control.update("following", true);
      const element = control.scrollRef.current;
      if (element) element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
    };
    return {
      following: current.mode === "following",
      released: current.mode === "released",
      anchored: current.mode === "anchored",
      atEnd: current.atEnd,
      onScroll: () => control.engine?.scrolled(),
      scrollToEnd: () => toEnd(false),
      followNewTurn: () => toEnd(true),
      control,
    };
  }, [control, current]);
}
