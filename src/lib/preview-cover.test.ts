// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { modalCoordinator } from "@oleafly/templates/modal-coordinator";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { followModalLayers } from "./preview-cover";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args: unknown) => {}));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

afterEach(() => {
  invoke.mockClear();
  usePreviewDetachedStore.setState({ projectId: null });
});

const covered = () => invoke.mock.calls.map(([, args]) => (args as { covered: boolean }).covered);

it("lowers the detached PDF while the palette, a dialog or any modal layer is open in its main window", () => {
  usePreviewDetachedStore.setState({ projectId: "paper" });
  const stop = followModalLayers();
  const palette = modalCoordinator.add(null);
  const confirm = modalCoordinator.add(null);
  modalCoordinator.remove(confirm);
  modalCoordinator.remove(palette);
  stop();

  expect(invoke.mock.calls.every(([command]) => command === "preview_owner_covered")).toBe(true);
  expect(covered()).toEqual([false, true, false]);
});

it("says nothing while the PDF is docked, and catches up when it detaches with a layer open", () => {
  const stop = followModalLayers();
  const settings = modalCoordinator.add(null);
  expect(covered()).toEqual([false]);
  usePreviewDetachedStore.setState({ projectId: "paper" });
  expect(covered()).toEqual([false, true]);
  usePreviewDetachedStore.setState({ projectId: null });
  modalCoordinator.remove(settings);
  stop();

  expect(covered()).toEqual([false, true, false]);
});

it("hands keep-above back when it stops while a layer is still open", () => {
  usePreviewDetachedStore.setState({ projectId: "paper" });
  const stop = followModalLayers();
  const dialog = modalCoordinator.add(null);
  stop();
  modalCoordinator.remove(dialog);

  expect(covered()).toEqual([false, true, false]);
});

function popup(state: string) {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-radix-popper-content-wrapper", "");
  const content = document.createElement("div");
  content.dataset.state = state;
  wrapper.append(content);
  document.body.append(wrapper);
  return { wrapper, content };
}

it("lowers the detached PDF while its main window shows a menu, a select or a popover, and not for a tooltip", async () => {
  usePreviewDetachedStore.setState({ projectId: "paper" });
  const stop = followModalLayers();
  const tooltip = popup("delayed-open");
  await Promise.resolve();
  const menu = popup("open");
  await Promise.resolve();
  menu.content.dataset.state = "closed";
  await Promise.resolve();
  menu.wrapper.remove();
  tooltip.wrapper.remove();
  const select = popup("open");
  await Promise.resolve();
  select.wrapper.remove();
  await Promise.resolve();
  stop();

  expect(covered()).toEqual([false, true, false, true, false]);
});

it("watches the page for menus only while the PDF is detached", async () => {
  const observe = vi.spyOn(MutationObserver.prototype, "observe");
  const stop = followModalLayers();
  const docked = popup("open");
  await Promise.resolve();
  expect(observe).not.toHaveBeenCalled();
  expect(covered()).toEqual([false]);

  usePreviewDetachedStore.setState({ projectId: "paper" });
  expect(observe).toHaveBeenCalledTimes(1);
  expect(covered()).toEqual([false, true]);

  usePreviewDetachedStore.setState({ projectId: null });
  docked.wrapper.remove();
  await Promise.resolve();
  stop();
  observe.mockRestore();

  expect(covered()).toEqual([false, true, false]);
});
