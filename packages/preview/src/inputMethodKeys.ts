// An input method can use a key itself, such as the Enter that confirms a
// Chinese word or the Escape that drops it. The page still gets that keydown,
// with key code 229 (UI Events, 7.3.1). Windows webviews also name the key
// "Process", but WebKit on macOS keeps its own name, so a dialog that saves on
// "Enter" would save a word that is only half typed. The Windows name is used
// everywhere instead. Letters and digits keep theirs, because macOS also takes
// the repeats of a held key for its accent popup, and Vim mode moves by them.
// So does "Dead", which starts an accent.
const USED_BY_INPUT_METHOD = 229;

export function installInputMethodKeys(ctor: { prototype: object } | undefined) {
  if (!ctor) return;
  const native = Object.getOwnPropertyDescriptor(ctor.prototype, "key");
  const nativeKey = native?.get;
  if (!nativeKey) return;
  Object.defineProperty(ctor.prototype, "key", {
    ...native,
    get(this: { readonly keyCode: number }): string {
      const key: string = nativeKey.call(this);
      const typesCharacter = key.length === 1 && key !== " ";
      return typesCharacter || key === "Dead" || this.keyCode !== USED_BY_INPUT_METHOD ? key : "Process";
    },
  });
}
