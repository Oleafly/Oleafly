import { getRoles, queryAllByRole } from "@testing-library/dom";

export interface MarkupInventory {
  readonly testIds: readonly string[];
  readonly tours: readonly string[];
  readonly roles: readonly string[];
  readonly markers?: readonly string[];
}

const SKIPPED_ROLES: ReadonlySet<string> = new Set(["generic", "none", "presentation", "paragraph"]);

function attributeValues(root: HTMLElement, attribute: string): string[] {
  const values = [...root.querySelectorAll(`[${attribute}]`)].map((node) => node.getAttribute(attribute) ?? "");
  return [...new Set(values)].sort();
}

function markerValues(root: HTMLElement, markers: readonly string[]): string[] {
  return markers.flatMap((marker) =>
    attributeValues(root, marker).map((value) => (value ? `${marker}=${value}` : marker)),
  );
}

export function markupInventory(root: HTMLElement, markers?: readonly string[]): MarkupInventory {
  const roles: string[] = [];
  const present = Object.keys(getRoles(root))
    .filter((role) => !SKIPPED_ROLES.has(role))
    .sort();
  for (const role of present) {
    const names = new Map<Element, string>();
    const shown = queryAllByRole(root, role, {
      name: (name, element) => {
        names.set(element, name);
        return true;
      },
    });
    for (const element of shown) {
      const name = names.get(element);
      roles.push(name ? `${role} "${name}"` : role);
    }
  }
  return {
    testIds: attributeValues(root, "data-testid"),
    tours: attributeValues(root, "data-tour"),
    roles,
    ...(markers ? { markers: markerValues(root, markers) } : {}),
  };
}
