// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dismissChatStorageNotice, useChatStorageNotices } from "./chat-storage-notices";

function Probe({ id }: Readonly<{ id: string }>) {
  const notices = useChatStorageNotices();
  return <output data-testid={id}>{`${notices.quota}:${notices.saveFailed}`}</output>;
}

afterEach(cleanup);

describe("chat storage notices", () => {
  it("raises a storage problem once for every chat on screen, and one dismissal clears it everywhere", () => {
    render(
      <>
        <Probe id="a" />
        <Probe id="b" />
      </>,
    );
    act(() => {
      window.dispatchEvent(new Event("oleafly:chats-quota-exceeded"));
    });
    expect(screen.getByTestId("a")).toHaveTextContent("true:false");
    expect(screen.getByTestId("b")).toHaveTextContent("true:false");

    act(() => {
      window.dispatchEvent(new CustomEvent("oleafly:chat-save-failed", { detail: { chatId: "c1" } }));
      dismissChatStorageNotice("quota");
    });
    expect(screen.getByTestId("a")).toHaveTextContent("false:true");
    expect(screen.getByTestId("b")).toHaveTextContent("false:true");
  });

  it("forgets the notices once no chat is mounted, and stops listening", () => {
    const first = render(<Probe id="a" />);
    act(() => {
      window.dispatchEvent(new Event("oleafly:chats-quota-exceeded"));
    });
    first.unmount();
    window.dispatchEvent(new Event("oleafly:chats-quota-exceeded"));

    render(<Probe id="a" />);
    expect(screen.getByTestId("a")).toHaveTextContent("false:false");
  });
});
