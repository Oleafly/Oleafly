import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpInstall: vi.fn(),
  acpAuthenticate: vi.fn(),
}));

import type { AcpElicitation } from "@/lib/acp";
import { APP_ERROR_PREFIX } from "@/lib/app-error";
import { loadNamespace } from "@/i18n";
import { AttachedNoticeStack } from "@/components/ui/attached-notice";
import { agent, session } from "./tests/ui-fixtures";
import { acpBanners, acpNotices, type AcpNoticeContext } from "./acp-notices";

beforeAll(async () => {
  await loadNamespace("notes");
});
afterEach(() => cleanup());
afterAll(restore);

const claude = agent("claude", {
  definition: { ...agent().definition, id: "claude", name: "Claude Code" },
  installed: false, canInstall: true,
});

function question(id: string, message: string): AcpElicitation {
  return {
    id, mode: "form", message, url: null, sessionId: "saved", toolCallId: null, expiresAt: Date.now() + 60_000,
    fields: [{ name: "answer", title: "Answer", description: null, kind: { type: "string", minLength: null, maxLength: null, format: null }, required: false, default: null, secret: false }],
  };
}

function context(overrides: Partial<AcpNoticeContext> = {}): AcpNoticeContext {
  return {
    projectId: "paper",
    agentName: "Research CLI",
    busy: false,
    elicitations: [],
    perform: vi.fn(),
    answer: vi.fn(async () => true),
    onError: vi.fn(),
    ...overrides,
  };
}

describe("notices above the CLI composer", () => {
  it("says nothing when nothing needs the user", () => {
    expect(acpNotices(context({ session: session(), selectedAgent: agent() }))).toEqual([]);
  });

  it("lists the environment first and what needs an answer after it", () => {
    const items = acpNotices(context({
      session: session("saved", { status: "auth_required", authMethods: [{ id: "browser", name: "Sign in in browser", description: null }] }),
      selectedAgent: claude,
      trust: { trusting: false, grant: vi.fn() },
      elicitations: [question("first", "Which section?"), question("second", "Which figure?")],
      writeConsent: { agent: "Claude Code", project: "Thesis", allow: vi.fn(), decline: vi.fn() },
      agentCanEdit: true,
    }));
    expect(items.map((item) => [item.id, item.group, item.tone])).toEqual([
      ["trust", "environment", "warning"],
      ["readiness", "environment", "warning"],
      ["sign-in", "attention", "warning"],
      ["elicitation:first", "attention", "neutral"],
      ["elicitation:second", "attention", "neutral"],
      ["write-consent", "attention", "warning"],
      ["agent-can-edit", "attention", "neutral"],
    ]);
    expect(items.map((item) => item.title)).toEqual([
      "Trust this folder to use CLI agents.",
      "Claude Code needs setup",
      "Sign in to Research CLI",
      "Research CLI asks:",
      "Research CLI asks:",
      "Let the agent change files",
      "This agent can change files in the linked project.",
    ]);
    expect(items.some((item) => item.onDismiss)).toBe(false);
  });

  it("trusts the folder from its notice and shows that it is working", () => {
    const grant = vi.fn();
    const [notice] = acpNotices(context({ trust: { trusting: false, grant } }));
    expect(notice.actions).toMatchObject([{ id: "trust-folder", label: "Trust this folder", variant: "primary", disabled: false }]);
    notice.actions?.[0].onSelect();
    expect(grant).toHaveBeenCalledOnce();
    expect(acpNotices(context({ trust: { trusting: true, grant } }))[0]).toMatchObject({
      busy: true,
      actions: [{ disabled: true }],
    });
  });

  it("offers the agent's setup inside its notice", () => {
    render(<AttachedNoticeStack items={acpNotices(context({ selectedAgent: claude }))} />);
    const notice = screen.getByTestId("acp-readiness-card");
    expect(notice).toHaveTextContent("Claude Code needs setup");
    expect(within(notice).getByTestId("acp-bridge-card-claude")).toHaveTextContent("Install the ACP bridge 1.2.3 to connect this agent.");
    expect(within(notice).getByRole("button", { name: "Install bridge" })).toBeInTheDocument();
  });

  it("puts the sign-in methods and the agent's questions in their notices", async () => {
    const answer = vi.fn(async () => true);
    render(
      <AttachedNoticeStack
        items={acpNotices(context({
          session: session("saved", { status: "auth_required", authMethods: [{ id: "browser", name: "Sign in in browser", description: null }] }),
          sessionAgent: agent(),
          elicitations: [question("first", "Which section?")],
          answer,
        }))}
      />,
    );
    const signIn = screen.getByTestId("acp-sign-in-notice");
    expect(within(signIn).getByText("Run research-fixture login")).toBeInTheDocument();
    expect(within(signIn).getByRole("button", { name: "Sign in in browser" })).toBeInTheDocument();
    expect(within(signIn).getByRole("button", { name: "Reconnect after sign-in" })).toBeInTheDocument();

    const request = within(screen.getByTestId("acp-elicitation-notice")).getByRole("group", { name: "Agent request" });
    expect(request).toHaveTextContent("Which section?");
    expect(request).not.toHaveTextContent("Research CLI asks:");
    fireEvent.click(within(request).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith("first", "decline", undefined));
  });

  it("asks before a note's agent may change files, and answers only through its own buttons", () => {
    const allow = vi.fn();
    const decline = vi.fn();
    render(
      <AttachedNoticeStack items={acpNotices(context({ writeConsent: { agent: "Claude Code", project: "Thesis", allow, decline } }))} />,
    );
    const notice = screen.getByTestId("note-agent-consent");
    expect(notice).toHaveTextContent(
      "Claude Code has no read-only mode, so it could change files in Thesis. Oleafly can't add one for it. Send this message anyway?",
    );
    fireEvent.click(within(notice).getByRole("button", { name: "Don't send" }));
    expect(decline).toHaveBeenCalledOnce();
    expect(allow).not.toHaveBeenCalled();
    fireEvent.click(within(notice).getByRole("button", { name: "Send anyway" }));
    expect(allow).toHaveBeenCalledOnce();
  });
});

describe("error banners at the top of the CLI timeline", () => {
  const dismiss = { onDismissError: vi.fn(), onDismissSessionError: vi.fn() };

  it("shows the panel's, the message's and the conversation's errors once each", () => {
    const banners = acpBanners({
      ...dismiss,
      error: "The agent executable is missing.",
      sessionError: "Permission response could not be sent.",
      session: session("saved", { status: "failed", error: "The agent stopped unexpectedly." }),
    });
    expect(banners.map((banner) => [banner.id, banner.tone, banner.message, banner.testId])).toEqual([
      ["error", "error", "The agent executable is missing.", "acp-banner-error"],
      ["session-error", "error", "Permission response could not be sent.", "acp-banner-session-error"],
      ["session", "error", "The agent stopped unexpectedly.", "acp-banner-session"],
    ]);
    banners[0].onDismiss?.();
    banners[1].onDismiss?.();
    expect(dismiss.onDismissError).toHaveBeenCalledOnce();
    expect(dismiss.onDismissSessionError).toHaveBeenCalledOnce();
    expect(banners[2]).not.toHaveProperty("onDismiss");
  });

  it("says a repeated error once, decodes a coded one and leaves a sign-in to its notice", () => {
    expect(acpBanners({ ...dismiss, error: "Lost the agent.", sessionError: "Lost the agent.", session: undefined })).toHaveLength(1);
    const coded = `${APP_ERROR_PREFIX}${JSON.stringify({ code: "acp.session.no_reply_with_output", params: { output: "panic: boom" }, detail: null })}`;
    expect(acpBanners({ ...dismiss, error: null, sessionError: null, session: session("saved", { status: "disconnected", error: coded }) })[0].message)
      .toBe("The agent disconnected before replying. Last output from the agent: panic: boom");
    expect(acpBanners({ ...dismiss, error: null, sessionError: " ", session: session("saved", { status: "auth_required", error: "Sign in again." }) }))
      .toEqual([]);
  });
});
