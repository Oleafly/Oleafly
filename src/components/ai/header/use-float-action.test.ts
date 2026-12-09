// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { PictureInPicture2 } from "lucide-react";
import { beforeEach, describe, expect, it } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useSettingsStore } from "@/store/settings";
import { useFloatAction } from "./use-float-action";

beforeEach(() => {
  useSettingsStore.setState({ chatFloating: false });
});

describe("useFloatAction", () => {
  it("offers Float on the pane's bar while the assistant is docked", () => {
    const { result } = renderHook(() => useFloatAction());

    expect(result.current).toMatchObject({
      id: "float",
      label: enAi.shell.float,
      icon: PictureInPicture2,
      disabled: false,
      testId: "ai-chat-float",
    });
    act(() => result.current?.onSelect());
    expect(useSettingsStore.getState().chatFloating).toBe(true);
  });

  it("drops the item while the assistant floats and passes the disabled state through", () => {
    const { result, rerender } = renderHook(({ disabled }) => useFloatAction(disabled), {
      initialProps: { disabled: true },
    });
    expect(result.current?.disabled).toBe(true);
    const first = result.current;
    rerender({ disabled: true });
    expect(result.current).toBe(first);

    act(() => useSettingsStore.setState({ chatFloating: true }));
    expect(result.current).toBeNull();
  });
});
