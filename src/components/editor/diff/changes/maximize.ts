import { useDiffStore } from "@/store/diff";
import { useSettingsStore } from "@/store/settings";

interface PaneLayout {
  showTree: boolean;
  assistantOpen: boolean;
  terminalOpen: boolean;
  workspaceHidden: boolean;
}

const MAXIMIZED: PaneLayout = {
  showTree: false,
  assistantOpen: true,
  terminalOpen: false,
  workspaceHidden: true,
};

const PANES = Object.keys(MAXIMIZED) as (keyof PaneLayout)[];

function layoutOf(state: PaneLayout): PaneLayout {
  return Object.fromEntries(PANES.map((pane) => [pane, state[pane]])) as unknown as PaneLayout;
}

export function maximizeDiff(key: string): void {
  const { maximized, setMaximized } = useDiffStore.getState();
  if (maximized) return;
  const saved = layoutOf(useSettingsStore.getState());
  let stop = () => {};
  setMaximized({
    key,
    restore: () => {
      stop();
      useSettingsStore.setState(saved);
    },
  });
  useSettingsStore.setState(MAXIMIZED);
  stop = useSettingsStore.subscribe((state) => {
    if (PANES.every((pane) => state[pane] === MAXIMIZED[pane])) return;
    stop();
    useDiffStore.getState().setMaximized(null);
  });
}

export function restoreDiff(key?: string): void {
  const { maximized, setMaximized } = useDiffStore.getState();
  if (!maximized || (key !== undefined && maximized.key !== key)) return;
  setMaximized(null);
  maximized.restore();
}
