import { describe, expect, it, vi } from "vitest";
import {
  activateInteractiveLanguageService,
  currentInteractiveLanguageService,
  restInteractiveLanguageService,
  subscribeInteractiveLanguageService,
  wantInteractiveLanguageService,
  type InteractiveLanguageServiceSession,
} from "./interactive-language-service";

function session(owner: object): InteractiveLanguageServiceSession {
  return {
    owner,
    projectId: "project",
    projectRevision: 1,
    kind: "tinymist",
    positionEncoding: "utf-16",
    client: {} as InteractiveLanguageServiceSession["client"],
    documentForPath: () => null,
  };
}

describe("a resting interactive language service", () => {
  it("goes away without telling listeners, and asks to be woken each time it is wanted", () => {
    const owner = {};
    const deactivate = activateInteractiveLanguageService(session(owner));
    const heard = vi.fn();
    const unsubscribe = subscribeInteractiveLanguageService(heard);
    const wake = vi.fn();

    restInteractiveLanguageService({}, wake);
    expect(currentInteractiveLanguageService()?.owner).toBe(owner);
    wantInteractiveLanguageService();
    expect(wake).not.toHaveBeenCalled();

    restInteractiveLanguageService(owner, wake);
    expect(currentInteractiveLanguageService()).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    wantInteractiveLanguageService();
    wantInteractiveLanguageService();
    expect(wake).toHaveBeenCalledTimes(2);
    deactivate();
    expect(heard).not.toHaveBeenCalled();

    const stop = activateInteractiveLanguageService(session({}));
    expect(heard).toHaveBeenCalledTimes(1);
    wantInteractiveLanguageService();
    stop();
    wantInteractiveLanguageService();
    expect(wake).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("can rest before any session was shown", () => {
    const wake = vi.fn();
    restInteractiveLanguageService({}, wake);
    wantInteractiveLanguageService();
    expect(wake).toHaveBeenCalledTimes(1);
    activateInteractiveLanguageService(session({}))();
  });
});
