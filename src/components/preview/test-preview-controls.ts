import { fireEvent, screen, within } from "@testing-library/react";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };

const BAR_MENUS = [enPreview.toolbar.export, enPreview.presentation.present];

function lastMenu(): HTMLElement {
  const menus = screen.getAllByRole("menu");
  return menus[menus.length - 1];
}

export function openPreviewMenu(name: string = enPreview.toolbar.more): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name }));
  return lastMenu();
}

export function openPreviewSubmenu(menu: HTMLElement, label: string): HTMLElement {
  fireEvent.click(within(menu).getByText(label));
  return lastMenu();
}

export function closePreviewMenus(): void {
  for (const menu of screen.queryAllByRole("menu").reverse()) fireEvent.keyDown(menu, { key: "Escape" });
}

function nestedPreviewControl(menu: HTMLElement, name: string, label: string): HTMLElement | null {
  if (name !== enPreview.toolbar.more) return null;
  for (const nested of BAR_MENUS) {
    if (!within(menu).queryByText(nested)) continue;
    const inside = within(openPreviewSubmenu(menu, nested)).queryByText(label);
    if (inside) return inside;
  }
  return null;
}

export function findPreviewControl(label: string): HTMLElement | null {
  const onBar = screen.queryByRole("button", { name: label }) ?? screen.queryByRole("radio", { name: label });
  if (onBar) return onBar;
  for (const name of [...BAR_MENUS, enPreview.toolbar.more]) {
    if (!screen.queryByRole("button", { name })) continue;
    const menu = openPreviewMenu(name);
    const item = within(menu).queryByText(label) ?? nestedPreviewControl(menu, name, label);
    if (item) return item;
    closePreviewMenus();
  }
  return null;
}

export function choosePreviewControl(label: string): void {
  const control = findPreviewControl(label);
  if (!control) throw new Error(`The preview toolbar has no control named ${label}`);
  fireEvent.click(control);
}
