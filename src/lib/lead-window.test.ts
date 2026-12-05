import { beforeEach, describe, expect, it, vi } from "vitest";

type LeadHandler = (event: { payload: unknown }) => void;

const mocks = vi.hoisted(() => ({
  label: "project-2" as string | null,
  handler: null as LeadHandler | null,
  listen: vi.fn(),
  windowLead: vi.fn(),
  logError: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@/lib/tauri-windows", () => ({ LEAD_WINDOW_EVENT: "window:lead", windowLead: mocks.windowLead }));
vi.mock("@/lib/window-events", () => ({ currentWindowLabel: () => mocks.label }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

type LeadWindow = typeof import("./lead-window");

let lead: LeadWindow;

function handOver(payload: unknown): void {
  if (!mocks.handler) throw new Error("not following the lead window");
  mocks.handler({ payload });
}

beforeEach(async () => {
  mocks.label = "project-2";
  mocks.handler = null;
  mocks.listen.mockReset().mockImplementation(async (_event: string, handler: LeadHandler) => {
    mocks.handler = handler;
    return () => {};
  });
  mocks.windowLead.mockReset().mockResolvedValue("main");
  mocks.logError.mockClear();
  vi.resetModules();
  lead = await import("./lead-window");
});

describe("the window that runs app-wide work", () => {
  it("is this window outside the desktop app, without asking", async () => {
    mocks.label = null;
    await lead.followLeadWindow();
    expect(lead.isLeadWindow()).toBe(true);
    expect(mocks.listen).not.toHaveBeenCalled();
    expect(mocks.windowLead).not.toHaveBeenCalled();
  });

  it("is not this window until the app names it, and follows every hand-over", async () => {
    expect(lead.isLeadWindow()).toBe(false);
    await lead.followLeadWindow();
    expect(mocks.listen).toHaveBeenCalledWith("window:lead", expect.any(Function));
    expect(lead.isLeadWindow()).toBe(false);

    handOver("project-2");
    expect(lead.isLeadWindow()).toBe(true);
    handOver(null);
    expect(lead.isLeadWindow()).toBe(false);
    handOver(42);
    expect(lead.isLeadWindow()).toBe(false);
  });

  it("asks once however often it is followed", async () => {
    await Promise.all([lead.followLeadWindow(), lead.followLeadWindow()]);
    await lead.followLeadWindow();
    expect(mocks.listen).toHaveBeenCalledTimes(1);
    expect(mocks.windowLead).toHaveBeenCalledTimes(1);
  });

  it("logs a lead it could not find and asks again next time", async () => {
    const failure = new Error("window registry gone");
    mocks.windowLead.mockRejectedValueOnce(failure).mockResolvedValueOnce("project-2");

    await lead.followLeadWindow();
    expect(mocks.logError).toHaveBeenCalledWith("find the window that runs app-wide work", failure);
    expect(lead.isLeadWindow()).toBe(false);

    await lead.followLeadWindow();
    expect(mocks.windowLead).toHaveBeenCalledTimes(2);
    expect(lead.isLeadWindow()).toBe(true);
  });

  it("tells a listener the current answer at once and then only real changes", async () => {
    const heard: boolean[] = [];
    const stop = lead.onLeadWindowChange((isLead) => heard.push(isLead));
    expect(heard).toEqual([false]);

    await lead.followLeadWindow();
    expect(heard).toEqual([false]);

    handOver("project-2");
    handOver("project-2");
    expect(heard).toEqual([false, true]);
    handOver("main");
    expect(heard).toEqual([false, true, false]);

    stop();
    handOver("project-2");
    expect(heard).toEqual([false, true, false]);
  });
});
