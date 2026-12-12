// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { PdfSurfaceHosts } from "./pdf-surface-hosts";

function Counter({ name, projectId }: Readonly<{ name: string; projectId: string }>) {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {`${name} ${projectId} ${count}`}
    </button>
  );
}

const NotesHost = (props: { projectId: string }) => <Counter name="notes" {...props} />;
const ReviewHost = (props: { projectId: string }) => <Counter name="review" {...props} />;

function hosts(projectId: string) {
  const props = {
    reader: { pdfLoadState: { status: "idle" }, pdfRef: { current: null }, rootRef: { current: null }, scale: 1, outlineOpen: false },
    document: null,
    projectId,
    reviewHost: ReviewHost,
    annotations: { host: NotesHost, annotate: true, comment: false },
    review: null,
    annotationsView: null,
  };
  return (
    <PdfSurfaceHosts
      props={props as unknown as ComponentProps<typeof PdfSurfaceHosts>["props"]}
      slots={{} as ComponentProps<typeof PdfSurfaceHosts>["slots"]}
      reviewLoad={null}
    />
  );
}

afterEach(cleanup);

describe("PdfSurfaceHosts", () => {
  it("starts notes and reviews afresh in another project, and keeps them in the same one", async () => {
    const view = render(hosts("a"));
    fireEvent.click(await screen.findByRole("button", { name: "notes a 0" }));
    fireEvent.click(screen.getByRole("button", { name: "review a 0" }));
    view.rerender(hosts("a"));
    expect(screen.getByRole("button", { name: "notes a 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "review a 1" })).toBeTruthy();

    view.rerender(hosts("b"));
    expect(screen.getByRole("button", { name: "notes b 0" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "review b 0" })).toBeTruthy();
  });
});
