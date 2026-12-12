// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import common from "@/i18n/locales/en/common.json" with { type: "json" };
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useSettingsStore } from "@/store/settings";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { type BuiltInRowInput, builtInRowControls, webKeyNotice } from "./built-in-row";

beforeAll(async () => {
  const { initTestI18n } = await import("@/components/ai/acp/tests/ui-fixtures");
  await initTestI18n();
});

beforeEach(() => {
  useSettingsStore.setState({ settingsOpen: false, settingsInitialSection: null, settingsScrollTarget: null });
});

async function translate() {
  const { i18n } = await import("@/i18n");
  return i18n.getFixedT<["common", "ai"]>(null, ["common", "ai"]);
}

const PERSONAS = [
  { id: "p-1", name: "Copyeditor", color: "ocean" },
  { id: "p-2", name: "Reviewer", color: "grape" },
];

async function row(overrides: Partial<Omit<BuiltInRowInput, "t">> = {}): Promise<ToolbarControl[]> {
  return builtInRowControls({
    t: await translate(),
    locked: false,
    effort: { provider: "openai", model: "gpt-5", levels: ["low", "medium", "high"], value: undefined, onChange: vi.fn() },
    access: { mode: "ask-for-approval", onChange: vi.fn(), onOpenProjectRules: vi.fn() },
    plan: { on: false, onToggle: vi.fn() },
    web: { on: false, needsKey: false, onChange: vi.fn() },
    persona: { personas: PERSONAS, activeId: null, onSelect: vi.fn() },
    ...overrides,
  });
}

function control(controls: readonly ToolbarControl[], id: string): ToolbarControl {
  const found = controls.find((entry) => entry.id === id);
  if (!found) throw new Error(`control ${id} missing`);
  return found;
}

describe("builtInRowControls", () => {
  it("lists effort, access, Plan, Web and Persona in that order, and folds persona first and access last", async () => {
    const controls = await row();
    expect(controls.map((entry) => [entry.id, entry.foldOrder])).toEqual([
      ["effort", 2],
      ["access", undefined],
      ["plan", 4],
      ["web", 3],
      ["persona", 1],
    ]);
  });

  it("leaves out effort for a model without levels and Persona when there are no personas", async () => {
    const controls = await row({
      effort: { provider: "openai", model: "gpt-4o", levels: [], value: undefined, onChange: vi.fn() },
      persona: { personas: [], activeId: null, onSelect: vi.fn() },
    });
    expect(controls.map((entry) => entry.id)).toEqual(["access", "plan", "web"]);
  });

  it("shows Plan as a toggle with its short label that flips plan mode", async () => {
    const onToggle = vi.fn();
    render(control(await row({ plan: { on: true, onToggle } }), "plan").render());
    const plan = screen.getByTestId("ai-plan-mode");
    expect(plan).toHaveAccessibleName(en.composer.planModeAriaLabel);
    expect(plan).toHaveTextContent(en.composer.plan);
    expect(plan).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(plan);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("shows Web as a toggle and marks it when the model needs a search key", async () => {
    const onChange = vi.fn();
    const { unmount } = render(control(await row({ web: { on: false, needsKey: true, onChange } }), "web").render());
    const web = screen.getByTestId("ai-web-toggle");
    expect(web).toHaveAccessibleName(en.web.ariaLabel);
    expect(web).toHaveTextContent(en.web.label);
    expect(web.querySelector("[data-attention]")).toBeNull();
    fireEvent.click(web);
    expect(onChange).toHaveBeenCalledWith(true);
    unmount();
    render(control(await row({ web: { on: true, needsKey: true, onChange } }), "web").render());
    expect(screen.getByTestId("ai-web-toggle").querySelector("[data-attention]")).not.toBeNull();
  });

  it("names the persona dropdown by the active persona and reads Persona when none is chosen", async () => {
    const onSelect = vi.fn();
    const { unmount } = render(control(await row({ persona: { personas: PERSONAS, activeId: null, onSelect } }), "persona").render());
    const none = screen.getByTestId("ai-persona-picker");
    expect(none).toHaveTextContent(en.composer.persona);
    expect(none).toHaveAccessibleName(en.composer.personaAriaLabel.replace("{{name}}", en.composer.personaNone));
    fireEvent.click(none);
    expect(await screen.findByTestId("ai-persona-none")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByTestId("ai-persona-Reviewer"));
    expect(onSelect).toHaveBeenLastCalledWith("p-2");
    unmount();

    render(control(await row({ persona: { personas: PERSONAS, activeId: "p-1", onSelect } }), "persona").render());
    const active = screen.getByTestId("ai-persona-picker");
    expect(active).toHaveTextContent("Copyeditor");
    expect(active).toHaveAccessibleName(en.composer.personaAriaLabel.replace("{{name}}", "Copyeditor"));
    fireEvent.click(active);
    fireEvent.click(await screen.findByTestId("ai-persona-none"));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("locks effort, access, Plan and Web while a turn runs, and leaves Persona open", async () => {
    const controls = await row({ locked: true });
    for (const id of ["effort", "access", "plan", "web"]) {
      const { unmount } = render(control(controls, id).render());
      expect(screen.getByRole("button", { name: /./u })).toHaveAttribute("aria-disabled", "true");
      unmount();
    }
    render(control(controls, "persona").render());
    expect(screen.getByTestId("ai-persona-picker")).not.toHaveAttribute("aria-disabled");
  });

  it("gives GLM-5.3 its Max default and older GLM models On and Off", async () => {
    const { unmount } = render(
      control(
        await row({ effort: { provider: "zai", model: "glm-5.3", levels: ["low", "high", "max"], value: undefined, onChange: vi.fn() } }),
        "effort",
      ).render(),
    );
    expect(screen.getByTestId("ai-effort-selector")).toHaveTextContent(en.effort.levels.max);
    unmount();
    render(
      control(
        await row({ effort: { provider: "zai", model: "glm-4.6", levels: ["none"], value: undefined, onChange: vi.fn() } }),
        "effort",
      ).render(),
    );
    expect(screen.getByTestId("ai-effort-selector")).toHaveTextContent(common.state.on);
  });
});

describe("webKeyNotice", () => {
  it("asks for a search key only while web access is on without one, and opens the search settings", async () => {
    const t = await translate();
    expect(webKeyNotice(t, { on: false, needsKey: true })).toBeNull();
    expect(webKeyNotice(t, { on: true, needsKey: false })).toBeNull();
    const notice = webKeyNotice(t, { on: true, needsKey: true });
    expect(notice).toMatchObject({ id: "web-key", group: "attention", tone: "warning", title: en.web.needsKey });
    expect(notice?.actions?.map((action) => action.label)).toEqual([en.web.addSearchKey]);
    notice?.actions?.[0].onSelect();
    expect(useSettingsStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsInitialSection: "integrations",
      settingsScrollTarget: "web-search",
    });
  });
});
