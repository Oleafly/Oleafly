// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLiveOllamaModels } from "./use-live-ollama-models";

const listOllamaModels = vi.hoisted(() => vi.fn<(host: string) => Promise<string[]>>());

vi.mock("@/lib/ollama", () => ({ listOllamaModels }));

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("useLiveOllamaModels", () => {
  it("lists the models the Ollama host has pulled, and none once the host goes away", async () => {
    listOllamaModels.mockReset().mockResolvedValue(["llama3:8b", "qwen3:4b"]);
    const { result, rerender } = renderHook(({ host }) => useLiveOllamaModels(host), {
      initialProps: { host: "http://127.0.0.1:11434" as string | undefined },
    });
    await waitFor(() => expect(result.current).toEqual(["llama3:8b", "qwen3:4b"]));
    expect(listOllamaModels).toHaveBeenCalledWith("http://127.0.0.1:11434");

    rerender({ host: undefined });
    expect(result.current).toEqual([]);
  });

  it("drops the listed models when the next host cannot be reached", async () => {
    listOllamaModels.mockReset()
      .mockResolvedValueOnce(["llama3:8b"])
      .mockRejectedValueOnce(new Error("Ollama not reachable at http://remote-host:11434"));
    const { result, rerender } = renderHook(({ host }) => useLiveOllamaModels(host), {
      initialProps: { host: "http://127.0.0.1:11434" },
    });
    await waitFor(() => expect(result.current).toEqual(["llama3:8b"]));

    rerender({ host: "http://remote-host:11434" });
    await waitFor(() => expect(result.current).toEqual([]));
    expect(listOllamaModels).toHaveBeenLastCalledWith("http://remote-host:11434");
  });

  it("ignores the answers of a host it has moved away from", async () => {
    const first = deferred<string[]>();
    const second = deferred<string[]>();
    const third = deferred<string[]>();
    listOllamaModels.mockReset()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const { result, rerender } = renderHook(({ host }) => useLiveOllamaModels(host), {
      initialProps: { host: "http://old-host:11434" },
    });
    rerender({ host: "http://gone-host:11434" });
    rerender({ host: "http://new-host:11434" });

    third.resolve(["mistral:7b"]);
    await waitFor(() => expect(result.current).toEqual(["mistral:7b"]));
    first.resolve(["llama3:8b"]);
    second.reject(new Error("Ollama not reachable at http://gone-host:11434"));
    await Promise.allSettled([first.promise, second.promise]);
    expect(result.current).toEqual(["mistral:7b"]);
  });
});
