import { afterEach, describe, expect, it } from "vitest";
import { useFormImagePickerStore } from "./form-image-picker";

afterEach(() => useFormImagePickerStore.getState().finish([]));

describe("useFormImagePickerStore", () => {
  it("answers with what was chosen, once", async () => {
    const picked = useFormImagePickerStore.getState().pick({ limit: null });
    expect(useFormImagePickerStore.getState().request?.limit).toBeNull();
    useFormImagePickerStore.getState().finish(["a.png", "b.png"]);
    expect(await picked).toEqual(["a.png", "b.png"]);
    expect(useFormImagePickerStore.getState().request).toBeNull();
  });

  it("answers an earlier request with none when another one starts", async () => {
    const first = useFormImagePickerStore.getState().pick({ limit: 1 });
    const second = useFormImagePickerStore.getState().pick({ limit: null });
    expect(await first).toEqual([]);
    useFormImagePickerStore.getState().finish(["c.png"]);
    expect(await second).toEqual(["c.png"]);
  });
});
