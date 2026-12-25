import { describe, expect, it } from "vitest";
import { nonLatinLayoutKey, pressedKey } from "./pressed-key";

const key = (typed: string, code: string, more: { keyCode?: number; altKey?: boolean } = {}) =>
  ({ key: typed, code, ...more });

describe("the key a shortcut is compared with", () => {
  it("is the letter on the key for layouts that type another script", () => {
    expect(pressedKey(key("ذ", "KeyB"))).toBe("b");
    expect(pressedKey(key("ه", "KeyI"))).toBe("i");
    expect(pressedKey(key("и", "KeyB"))).toBe("b");
    expect(pressedKey(key("И", "KeyB"))).toBe("b");
    expect(pressedKey(key("נ", "KeyB"))).toBe("b");
    expect(pressedKey(key("β", "KeyB"))).toBe("b");
    expect(pressedKey(key("ब", "KeyB"))).toBe("b");
    expect(pressedKey(key("ㅠ", "KeyB"))).toBe("b");
    expect(pressedKey(key("۲", "Digit2"))).toBe("2");
  });

  it("covers keys that type a mark, a ligature or nothing the browser can name", () => {
    expect(pressedKey(key("\u064b", "KeyR"))).toBe("r");
    expect(pressedKey(key("،", "KeyT"))).toBe("t");
    expect(pressedKey(key("لا", "KeyB"))).toBe("b");
    expect(pressedKey(key("Unidentified", "KeyB"))).toBe("b");
    expect(pressedKey(key("Unidentified", "Lang1"))).toBe("unidentified");
  });

  it("covers the brackets and joiners that Shift types on Persian and Arabic letter keys", () => {
    expect(pressedKey(key("]", "KeyO", { keyCode: 79 }))).toBe("o");
    expect(pressedKey(key("«", "KeyL", { keyCode: 76 }))).toBe("l");
    expect(pressedKey(key("\u200c", "KeyB", { keyCode: 66 }))).toBe("b");
    expect(pressedKey(key("[", "BracketLeft", { keyCode: 219 }))).toBe("[");
    expect(pressedKey(key("©", "KeyG", { keyCode: 71, altKey: true }))).toBe("©");
  });

  it("stays the typed character on Latin layouts, wherever the key is", () => {
    expect(pressedKey(key("B", "KeyB", { keyCode: 66 }))).toBe("b");
    expect(pressedKey(key("z", "KeyY", { keyCode: 90 }))).toBe("z");
    expect(pressedKey(key("q", "KeyA", { keyCode: 81 }))).toBe("q");
    expect(pressedKey(key("é", "Digit2", { keyCode: 50 }))).toBe("é");
    expect(pressedKey(key("é", "KeyW", { keyCode: 87 }))).toBe("é");
    expect(pressedKey(key("§", "Digit3", { keyCode: 51 }))).toBe("§");
    expect(pressedKey(key(",", "KeyM", { keyCode: 188 }))).toBe(",");
    expect(pressedKey(key("Enter", "Enter", { keyCode: 13 }))).toBe("enter");
    expect(nonLatinLayoutKey(key("b", "KeyB", { keyCode: 66 }))).toBeNull();
  });
});
