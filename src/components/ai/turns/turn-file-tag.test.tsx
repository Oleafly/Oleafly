// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { loadNamespace } from "@/i18n";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import { TurnFileTag, turnFileTagKind } from "./turn-file-tag";

beforeAll(() => loadNamespace("annotations"));

describe("turnFileTagKind", () => {
  it("names a committed file first, then what happened to it since the turn", () => {
    expect(turnFileTagKind("undone", "abc1234", false)).toBe("committed");
    expect(turnFileTagKind("edited", null, true)).toBe("edited");
    expect(turnFileTagKind("undone", undefined, true)).toBe("reverted");
    expect(turnFileTagKind("partial", null, false)).toBe("partlyReverted");
    expect(turnFileTagKind("applied", "", true)).toBe("accepted");
    expect(turnFileTagKind("applied", null, false)).toBeNull();
  });
});

describe("TurnFileTag", () => {
  it.each([
    ["edited", enAnnotations.review.state.edited],
    ["reverted", enAnnotations.turn.reverted],
    ["partlyReverted", enAnnotations.turn.partlyReverted],
    ["accepted", enAnnotations.turn.accepted],
  ] as const)("labels a %s file", (kind, label) => {
    render(<TurnFileTag kind={kind} />);

    expect(screen.getByText(label).closest("[data-turn-tag]")).toHaveAttribute("data-turn-tag", kind);
  });

  it("names the short hash of the commit a file went into", () => {
    render(<TurnFileTag kind="committed" commit="0123456789abcdef" />);

    expect(screen.getByText(enAnnotations.turn.committed.replace("{{commit}}", "0123456"))).toBeInTheDocument();
  });

  it("still says committed when it was not told the commit", () => {
    const { container } = render(<TurnFileTag kind="committed" />);

    expect(container.querySelector('[data-turn-tag="committed"]')).toHaveTextContent(
      enAnnotations.turn.committed.replace("{{commit}}", "").trim(),
    );
  });

  it("shows nothing for a file with nothing to say", () => {
    const { container } = render(<TurnFileTag kind={null} />);

    expect(container).toBeEmptyDOMElement();
  });
});
