// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Announcer, announce } from "./announcer";

beforeEach(() => {
  vi.useFakeTimers();
  render(<Announcer />);
});

afterEach(() => {
  vi.useRealTimers();
});

function say(message: string, politeness?: "polite" | "assertive") {
  act(() => announce(message, politeness));
}

function settle() {
  act(() => {
    vi.advanceTimersByTime(100);
  });
}

describe("announce", () => {
  it("puts a polite message in the status region after a short pause", () => {
    say("Compiled successfully");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    settle();
    expect(screen.getByRole("status")).toHaveTextContent("Compiled successfully");
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
  });

  it("clears the region first so the same message is read again", () => {
    say("Saved");
    settle();
    say("Saved");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    settle();
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });

  it("keeps only the latest of several quick messages", () => {
    say("Compiling");
    say("Compiled with warnings");
    settle();
    expect(screen.getByRole("status")).toHaveTextContent("Compiled with warnings");
  });

  it("uses the alert region for assertive messages", () => {
    say("Compile failed", "assertive");
    settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Compile failed");
  });

  it("ignores blank messages", () => {
    say("Ready");
    settle();
    say("   ");
    settle();
    expect(screen.getByRole("status")).toHaveTextContent("Ready");
  });
});
