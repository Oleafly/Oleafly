// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEFAULT_WRITING_SETTINGS } from "@oleafly/preflight/writing/settings";
import { useFilesStore } from "@/store/files";
import { WritingOptions } from "./WritingOptions";

const FIND = "eye tracker";
const REPLACE = "eye-tracker";

describe("WritingOptions", () => {
  it("wraps a project rule instead of cutting its replacement off", () => {
    useFilesStore.setState({
      projectWritingSettings: {
        ...DEFAULT_WRITING_SETTINGS,
        rules: [{ id: "rule-1", find: FIND, replace: REPLACE, note: null }],
      },
    } as never);
    render(<WritingOptions />);
    const row = screen.getByTestId("preflight-writing-rule").parentElement as HTMLElement;
    expect(row).toHaveTextContent(`${FIND}${REPLACE}`);
    expect(row).not.toHaveClass("truncate");
    expect(row).toHaveClass("break-words");
  });
});
