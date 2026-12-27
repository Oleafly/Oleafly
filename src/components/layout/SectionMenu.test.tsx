// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runSectionAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/section-moves", () => ({ runSectionAction }));

import enWorkspace from "@/i18n/locales/en/workspace.json";
import { SectionMenu } from "./SectionMenu";

const words = enWorkspace.structure;
const open = vi.fn();

beforeEach(() => {
  runSectionAction.mockClear();
  open.mockClear();
  render(
    <SectionMenu sectionAt={(target) => (target.id === "two" ? { path: "main.tex", from: 40, title: "Two", open } : null)}>
      <div>
        <button type="button" id="two" data-testid="row" />
        <button type="button" data-testid="empty" />
      </div>
    </SectionMenu>,
  );
});

afterEach(cleanup);

function choose(name: string) {
  fireEvent.contextMenu(screen.getByTestId("row"));
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

describe("the menu of a section", () => {
  it.each([
    [words.moveUp, "up"],
    [words.moveDown, "down"],
    [words.promote, "promote"],
    [words.demote, "demote"],
  ])("%s changes the section under the pointer", (name, action) => {
    choose(name);
    expect(runSectionAction).toHaveBeenCalledWith("main.tex", 40, "Two", action);
  });

  it("goes to the section", () => {
    choose(words.goTo);
    expect(open).toHaveBeenCalledTimes(1);
    expect(runSectionAction).not.toHaveBeenCalled();
  });

  it("does not open where there is no section", () => {
    fireEvent.contextMenu(screen.getByTestId("empty"));
    expect(screen.queryByTestId("outline-section-menu")).toBeNull();
  });
});
