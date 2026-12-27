import { base } from "w3c-keyname";

export interface PressedKeyEvent {
  readonly key: string;
  readonly code?: string;
  readonly keyCode?: number;
  readonly altKey?: boolean;
}

const PHYSICAL_KEY = /^(?:Key([A-Z])|Digit(\d))$/;
const OTHER_SCRIPT =
  /^(?:(?![\p{scx=Latin}\p{scx=Common}\p{scx=Inherited}])[\p{L}\p{M}\p{N}\p{P}\p{S}])+$/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function physicalKey(event: PressedKeyEvent): string | null {
  const match = PHYSICAL_KEY.exec(event.code ?? "");
  return match ? (match[1] ?? match[2]).toLowerCase() : null;
}

// Shift on a Persian or Arabic letter key also types marks, brackets and
// joiners. The script does not identify those, but the key code of a letter
// key is still its Latin letter, and no Latin layout types a symbol from one
// without Alt.
function symbolOnLetterKey(event: PressedKeyEvent): string | null {
  const code = event.keyCode ?? 0;
  if (event.altKey || event.key.length !== 1 || LETTER_OR_DIGIT.test(event.key)) return null;
  return code >= 65 && code <= 90 ? String.fromCodePoint(code).toLowerCase() : null;
}

/**
 * The Latin letter or digit on the key when the keyboard layout types another
 * script, or null on a Latin layout. Chromium reports "Unidentified" for a key
 * that types two characters, such as the lam-alef on the Arabic B key.
 */
export function nonLatinLayoutKey(event: PressedKeyEvent): string | null {
  if (event.key === "Unidentified" || OTHER_SCRIPT.test(event.key)) return physicalKey(event);
  return symbolOnLetterKey(event);
}

export function typesWithoutShift(event: PressedKeyEvent, character: string): boolean {
  return base[event.keyCode ?? 0] === character;
}

/** The key to compare with a shortcut's letter, on any keyboard layout. */
export function pressedKey(event: PressedKeyEvent): string {
  return nonLatinLayoutKey(event) ?? event.key.toLowerCase();
}
