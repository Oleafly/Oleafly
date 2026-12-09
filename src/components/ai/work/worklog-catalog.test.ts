// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worklog from "@/i18n/locales/en/worklog.json" with { type: "json" };

type Listener = (language: string, namespace: string) => void;

const fake = vi.hoisted(() => {
  const bundles = new Set<string>();
  const started: Array<() => void> = [];
  const added = new Set<(language: string, namespace: string) => void>();
  const i18n = {
    isInitialized: false,
    language: "de",
    hasResourceBundle: (language: string, namespace: string) => bundles.has(`${language}/${namespace}`),
    addResourceBundle: vi.fn((language: string, namespace: string) => {
      bundles.add(`${language}/${namespace}`);
    }),
    on: (event: string, listener: () => void) => {
      if (event === "initialized") started.push(listener);
    },
    store: {
      on: (_event: string, listener: (language: string, namespace: string) => void) => {
        added.add(listener);
      },
      off: (_event: string, listener: (language: string, namespace: string) => void) => {
        added.delete(listener);
      },
    },
  };
  return { i18n, bundles, started, added, loadNamespace: vi.fn(), logError: vi.fn() };
});

vi.mock("@/i18n", () => ({ i18n: fake.i18n, loadNamespace: fake.loadNamespace }));
vi.mock("@/lib/log", () => ({ logError: fake.logError }));

async function load(initialized: boolean) {
  vi.resetModules();
  fake.i18n.isInitialized = initialized;
  return import("./worklog-catalog");
}

function announce(language: string, namespace: string) {
  for (const listener of [...fake.added] as Listener[]) listener(language, namespace);
}

beforeEach(() => {
  fake.bundles.clear();
  fake.started.length = 0;
  fake.added.clear();
  fake.i18n.language = "de";
  fake.i18n.addResourceBundle.mockClear();
  fake.loadNamespace.mockReset().mockResolvedValue(undefined);
  fake.logError.mockReset();
});

describe("work log strings", () => {
  it("adds the English strings and asks for the reader's language once i18n starts", async () => {
    await load(false);
    expect(fake.i18n.addResourceBundle).not.toHaveBeenCalled();
    expect(fake.loadNamespace).not.toHaveBeenCalled();

    for (const start of fake.started) start();

    expect(fake.i18n.addResourceBundle).toHaveBeenCalledWith("en", "worklog", worklog, true, false);
    expect(fake.loadNamespace).toHaveBeenCalledWith("worklog");
  });

  it("adds them at once when i18n already runs, and keeps English strings that are already in", async () => {
    fake.bundles.add("en/worklog");

    await load(true);

    expect(fake.i18n.addResourceBundle).not.toHaveBeenCalled();
    expect(fake.loadNamespace).toHaveBeenCalledWith("worklog");
  });

  it("logs a translated catalog that fails to load", async () => {
    const failure = new Error("offline");
    fake.loadNamespace.mockRejectedValue(failure);

    await load(true);

    await waitFor(() => expect(fake.logError).toHaveBeenCalledWith("load the work log strings", failure));
  });

  it("stamps the catalog by language and by whether its work log strings arrived", async () => {
    const { useWorklogCatalog, worklogCatalogStamp } = await load(true);
    const view = renderHook(() => useWorklogCatalog());
    expect(view.result.current).toBe("de:false");

    act(() => announce("de", "settings"));
    expect(view.result.current).toBe("de:false");

    act(() => {
      fake.bundles.add("de/worklog");
      announce("de", "worklog");
    });
    expect(view.result.current).toBe("de:true");
    expect(worklogCatalogStamp()).toBe("de:true");

    view.unmount();
    expect(fake.added.size).toBe(0);
  });
});
