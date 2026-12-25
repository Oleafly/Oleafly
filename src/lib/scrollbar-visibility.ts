import { useSettingsStore } from "@/store/settings";

export function installScrollbarVisibility(root: HTMLElement = document.documentElement): () => void {
  const apply = ({ alwaysShowScrollbars }: { alwaysShowScrollbars: boolean }) => {
    root.toggleAttribute("data-scrollbars-always", alwaysShowScrollbars);
  };
  apply(useSettingsStore.getState());
  return useSettingsStore.subscribe(apply);
}
