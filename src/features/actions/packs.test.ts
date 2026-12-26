import { beforeAll, describe, expect, it } from "vitest";
import { commandLine, commandOn, isCommandStep, looksLegacy, questionsOf, shellNeed, valuesRunAsCode } from "@oleafly/actions";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { type RunContext, valuesFor } from "./context";
import { ACTION_ICONS } from "./icons";
import { PACKS, packActions, packOf } from "./packs";
import starters from "./starter-packs.json" with { type: "json" };

const context: RunContext = {
  projectId: "p",
  projectName: "Thesis",
  mainDoc: "main.tex",
  files: ["main.tex"],
  folders: { project: "/t", build: ".oleafly/build", buildName: "_oleafly_entry" },
  spot: null,
};

beforeAll(() => loadNamespace("automation"));

describe("starter packs", () => {
  it("holds every action of the file, with a name, an icon and a label for each question", () => {
    const actions = packActions();
    expect(actions).toHaveLength(PACKS.reduce((count, pack) => count + starters[pack].length, 0));
    expect(new Set(actions.map((action) => action.id)).size).toBe(actions.length);
    for (const action of actions) {
      expect(action.name).toBe(english.packs.actions[action.id.slice(5) as keyof typeof english.packs.actions]);
      expect(Object.hasOwn(ACTION_ICONS, action.icon), action.id).toBe(true);
      expect(packOf(action.group)).not.toBeNull();
      for (const question of questionsOf(action.steps, "linux")) expect(action.labels[question.number], action.id).toBeTruthy();
    }
    expect(Object.keys(english.packs.actions)).toHaveLength(actions.length);
  });

  it("has commands that split cleanly and need no shell on any system", () => {
    for (const action of packActions()) {
      for (const system of ["windows", "macos", "linux"] as const) {
        expect(valuesRunAsCode(action.steps, system), action.id).toBe(false);
        for (const step of action.steps.filter(isCommandStep)) {
          if (step.kind !== "program") continue;
          const command = commandOn(step, system);
          const answers = { "1": "a", "2": "b" };
          expect(commandLine(command, valuesFor(step.folder, context, answers, [])).ok, command).toBe(true);
          expect(shellNeed(command), command).toBeNull();
          expect(looksLegacy(command), command).toBe(false);
        }
      }
    }
  });
});
