import { describe, expect, it } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import {
  createSkillCommands,
  createSlashCommands,
  slashMenuId,
  slashOptionId,
  type ComposerCommandActions,
} from "./composer-command-registry";

type ActionName =
  | "archive-chat"
  | "fork-chat"
  | "open-goal"
  | "open-mcp"
  | "open-model"
  | "record-skill"
  | "toggle-plan";

function actionLayer(calls: ActionName[]): ComposerCommandActions {
  return {
    archiveChat: () => calls.push("archive-chat"),
    forkChat: () => calls.push("fork-chat"),
    openGoalEditor: () => calls.push("open-goal"),
    openMcpSettings: () => calls.push("open-mcp"),
    openModelPicker: () => calls.push("open-model"),
    recordSkill: () => calls.push("record-skill"),
    togglePlanMode: () => calls.push("toggle-plan"),
  };
}

describe("composer command registry", () => {
  it.each([
    ["archive", "archive-chat"],
    ["fork-chat", "fork-chat"],
    ["goal", "open-goal"],
    ["mcp", "open-mcp"],
    ["model", "open-model"],
    ["plan-mode", "toggle-plan"],
    ["record-skill", "record-skill"],
  ] as const)("dispatches the %s slash command to its real action", (id, expected) => {
    const calls: ActionName[] = [];
    const command = createSlashCommands(actionLayer(calls)).find((item) => item.id === id);

    command?.action();

    expect(calls).toEqual([expected]);
  });

  it("omits commands whose context-dependent action is unavailable", () => {
    const actions = actionLayer([]);
    actions.archiveChat = undefined;
    actions.forkChat = undefined;
    actions.openGoalEditor = undefined;
    actions.openModelPicker = undefined;
    actions.recordSkill = undefined;
    actions.togglePlanMode = undefined;

    expect(createSlashCommands(actions).map((command) => command.id)).toEqual(["mcp"]);
  });

  it("offers one insert command per skill, searchable by id", () => {
    const commands = createSkillCommands([
      { id: "paper-lookup", name: "Paper Lookup", description: "Search literature APIs." },
      { id: "peer-review", name: "Peer Review", description: "Review a manuscript." },
    ]);

    expect(commands.map((command) => command.id)).toEqual([
      "skill:paper-lookup",
      "skill:peer-review",
    ]);
    expect(commands[0]).toMatchObject({
      kind: "insert",
      insertText: "/paper-lookup ",
      group: "Skills",
      keywords: "paper-lookup",
      label: "Paper Lookup",
    });
    expect(commands[0].action()).toBeUndefined();
  });

  it("names the plan mode command after what picking it will do", () => {
    const planCommand = (planMode: boolean) =>
      createSlashCommands({ ...actionLayer([]), planMode }).find((command) => command.id === "plan-mode")?.label;

    expect(planCommand(false)).toBe(enAi.commands.planMode.enableLabel);
    expect(planCommand(true)).toBe(enAi.commands.planMode.disableLabel);
  });

  it("gives the skill menu and its options ids apart from the command menu's", () => {
    expect(slashMenuId("commands")).toBe("ai-slash-command-menu");
    expect(slashMenuId("skills")).toBe("ai-skill-menu");
    expect(slashOptionId("commands", "mcp")).toBe("ai-slash-command-mcp");
    expect(slashOptionId("skills", "skill:peer-review")).toBe("ai-skill-skill:peer-review");
  });

  it("keeps the built-in commands as plain actions", () => {
    for (const command of createSlashCommands(actionLayer([]))) {
      expect(command.kind, command.id).toBeUndefined();
      expect(command.insertText, command.id).toBeUndefined();
    }
  });
});
