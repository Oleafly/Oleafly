const OPEN_LAYER = "[data-radix-popper-content-wrapper] > [data-state='open']";

export function hasOpenFloatingLayer(root: ParentNode = document): boolean {
  return root.querySelector(OPEN_LAYER) !== null;
}

export function watchFloatingLayers(onChange: (open: boolean) => void, root: HTMLElement = document.body): () => void {
  let last: boolean | null = null;
  const check = () => {
    const open = hasOpenFloatingLayer(root);
    if (open === last) return;
    last = open;
    onChange(open);
  };
  const observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] });
  check();
  return () => observer.disconnect();
}
