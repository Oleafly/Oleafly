import { afterEach, describe, expect, it, vi } from "vitest";
import { installInputMethodKeys } from "./inputMethodKeys";

function keyEventConstructor() {
  return class KeyEvent {
    constructor(
      readonly type: string,
      private readonly name: string,
      readonly keyCode: number,
    ) {}
    get key() {
      return this.name;
    }
  };
}

function keyName(type: string, name: string, keyCode: number): string {
  const KeyEvent = keyEventConstructor();
  installInputMethodKeys(KeyEvent);
  return new KeyEvent(type, name, keyCode).key;
}

afterEach(() => vi.unstubAllGlobals());

describe("the name of a key", () => {
  it.each(["Enter", "Escape", "Tab", "ArrowDown", "Backspace", " ", "Unidentified", "Process"])(
    "is Process when an input method used %j",
    (name) => {
      expect(keyName("keydown", name, 229)).toBe("Process");
    },
  );

  it.each([
    ["Enter", 13],
    ["Escape", 27],
    ["g", 71],
  ])("stays %s when the key reached the page", (name, keyCode) => {
    expect(keyName("keydown", name, keyCode)).toBe(name);
  });

  it("stays the letter of a held key, whose repeats macOS takes for its accent popup", () => {
    expect(keyName("keydown", "j", 229)).toBe("j");
  });

  it("stays Dead for a key that starts an accent", () => {
    expect(keyName("keydown", "Dead", 229)).toBe("Dead");
  });

  it("stays å, whose keypress carries 229 as the letter's own code", () => {
    expect(keyName("keypress", "å", 229)).toBe("å");
  });

  it("is corrected by the polyfills that every window loads first", async () => {
    const KeyEvent = keyEventConstructor();
    vi.stubGlobal("KeyboardEvent", KeyEvent);
    vi.resetModules();
    await import("./polyfills");
    expect(new KeyEvent("keydown", "Enter", 229).key).toBe("Process");
  });

  it("needs no keyboard events, as in a worker", () => {
    class Bare {}
    expect(() => {
      installInputMethodKeys(undefined);
      installInputMethodKeys(Bare);
    }).not.toThrow();
    expect("key" in Bare.prototype).toBe(false);
  });
});
