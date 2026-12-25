// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { importTexmaker } from "@oleafly/actions";
import { describe, expect, it } from "vitest";
import { readableBody } from "./ImportActionsDialog";

describe("an imported tag", () => {
  it("reads the way it goes into the document", () => {
    const [ovrline, environment] = importTexmaker("[texmaker]\nUser\\Tag1=\\\\ovrline{@}@\nUser\\Menu1=ovrline\nUser\\Tag2=%LTR\nUser\\Menu2=LTR\n");
    const body = (item: typeof ovrline) => (item.kind === "snippet" ? readableBody(item.body) : "");
    expect(body(ovrline)).toBe("\\ovrline{…}…");
    expect(body(environment)).toMatch(/^\\begin\{LTR\}\n/u);
    expect(readableBody("\\\\cite{${1@cite}\\} costs \\$5 ${2:name}")).toBe("\\cite{…} costs $5 name");
  });
});
