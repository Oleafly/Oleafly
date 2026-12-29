// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enShell from "@/i18n/locales/en/shell.json";

const mocks = vi.hoisted(() => ({ name: null as string | null, goBack: vi.fn(), goHome: vi.fn() }));

vi.mock("@/features/project-trail", () => ({
  goBack: mocks.goBack,
  goHome: mocks.goHome,
  useWayBackName: () => mocks.name,
}));

import { ProjectHomeButtons } from "./HomeBrandButton";

describe("the Oleafly name in a project", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is one Home button when the project was opened from the home screen", async () => {
    mocks.name = null;
    render(<ProjectHomeButtons compact={false} />);
    const home = screen.getByRole("button");
    expect(home).toHaveAccessibleName("Home");
    expect(home).toHaveTextContent("Home");
    await userEvent.hover(home);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(enShell.home.tooltip);
    await userEvent.click(home);
    expect(mocks.goHome).toHaveBeenCalledOnce();
    expect(home).toHaveClass("focus-visible:bg-focus");
  });

  it("is a Back and a Home button when the project was opened from somewhere else", async () => {
    mocks.name = "PhD";
    render(<ProjectHomeButtons compact={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Go back to “PhD”" }));
    expect(mocks.goBack).toHaveBeenCalledOnce();
    const overlay = screen.getByRole("button", { name: "Home" }).closest("span.pointer-events-none");
    for (const state of ["group-hover", "group-has-[:focus-visible]", "[@media(hover:none)]"]) {
      expect(overlay).toHaveClass(`${state}:pointer-events-auto`, `${state}:opacity-100`);
    }
    const home = screen.getByRole("button", { name: "Home" });
    await userEvent.hover(home);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(enShell.home.goHome);
    await userEvent.click(home);
    expect(mocks.goHome).toHaveBeenCalledOnce();
  });
});
