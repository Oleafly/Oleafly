import type { Action, Step } from "@oleafly/actions";

export const testAction = (id: string, steps: Step[], rest: Partial<Action> = {}): Action => ({
  id, name: id, icon: "play", group: "", languages: "any", steps, labels: {}, keys: "", slash: "", pinned: false, confirm: false, runs: "manual", ...rest,
});
