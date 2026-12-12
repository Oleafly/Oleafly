// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { hasOpenFloatingLayer, watchFloatingLayers } from "./floating-layers";

afterEach(() => {
  document.body.replaceChildren();
});

function layer(state: string) {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-radix-popper-content-wrapper", "");
  const content = document.createElement("div");
  content.dataset.state = state;
  wrapper.append(content);
  document.body.append(wrapper);
  return content;
}

it("counts an open menu, select or popover and nothing else", () => {
  expect(hasOpenFloatingLayer()).toBe(false);
  layer("delayed-open");
  layer("closed");
  expect(hasOpenFloatingLayer()).toBe(false);
  layer("open");
  expect(hasOpenFloatingLayer()).toBe(true);
});

it("reports each change once, as layers open and close", async () => {
  const changes = vi.fn();
  const stop = watchFloatingLayers(changes);
  const menu = layer("open");
  await Promise.resolve();
  const submenu = layer("open");
  await Promise.resolve();
  submenu.parentElement?.remove();
  await Promise.resolve();
  menu.dataset.state = "closed";
  await Promise.resolve();
  stop();
  layer("open");
  await Promise.resolve();
  expect(changes.mock.calls.map(([open]) => open)).toEqual([false, true, false]);
});
