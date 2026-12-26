import type { ActionSystem } from "@oleafly/actions";
import { keyPlatform } from "@/lib/keyboard";

export function currentSystem(): ActionSystem {
  const platform = keyPlatform();
  return platform === "mac" ? "macos" : platform;
}
