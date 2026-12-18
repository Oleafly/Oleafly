export interface ScreenAnchors {
  readonly register: (element: Element | null) => () => void;
  readonly shown: () => Element | null;
}

function onScreen(element: Element): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) return false;
  return element.checkVisibility?.() !== false;
}

export function createScreenAnchors(): ScreenAnchors {
  const elements = new Set<Element>();
  return {
    register: (element) => {
      if (!element) return () => {};
      elements.add(element);
      return () => {
        elements.delete(element);
      };
    },
    shown: () => {
      for (const element of elements) if (onScreen(element)) return element;
      return null;
    },
  };
}
