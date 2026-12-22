// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enCollab from "@/i18n/locales/en/collab.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { loadNamespace } from "@/i18n";
import type { CollabShareProgress } from "@/lib/tauri";
import { useShareDialog } from "@/components/collab/share-dialog";
import { installOverleafLiveActions, useLiveBackend } from "@/lib/collab-live-bridge";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useCollabLiveStore } from "../live/live-store";
import { OLEAFLY_SERVER } from "../default-server";
import { useCollabStore } from "../store";
import {
  BOB,
  BOB_ID,
  account,
  CAROL,
  SERVER_ID,
  capabilities,
  collabError,
  fill,
  libraryProject,
  person,
  projectMember,
  projectSummary,
  server,
  shareCheck,
  shareInfo,
  signedOutServer,
} from "../tests/fixtures";
import { allowRadixSelect, chooseOption } from "../tests/select";

const mocks = vi.hoisted(() => ({
  collabShareInfo: vi.fn(),
  collabShareCheck: vi.fn(),
  collabShareProject: vi.fn(),
  onCollabShareProgress: vi.fn(),
  collabProjectSummary: vi.fn(),
  collabMembersList: vi.fn(),
  collabMemberSet: vi.fn(),
  collabMemberRemove: vi.fn(),
  collabPeopleSearch: vi.fn(),
  collabLinkSharingSet: vi.fn(),
  collabStopSharing: vi.fn(),
  collabTransferOwnership: vi.fn(),
  collabLeaveProject: vi.fn(),
  collabServersList: vi.fn(),
  collabServerProbe: vi.fn(),
  collabServerSignIn: vi.fn(),
  collabServerSignInCancel: vi.fn(),
  copyIntoLibrary: vi.fn(),
  unlinkOverleaf: vi.fn(),
}));

vi.mock("@/lib/tauri-collab", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri-collab")>()),
  collabShareInfo: mocks.collabShareInfo,
  collabShareCheck: mocks.collabShareCheck,
  collabShareProject: mocks.collabShareProject,
  onCollabShareProgress: mocks.onCollabShareProgress,
  collabProjectSummary: mocks.collabProjectSummary,
  collabMembersList: mocks.collabMembersList,
  collabMemberSet: mocks.collabMemberSet,
  collabMemberRemove: mocks.collabMemberRemove,
  collabPeopleSearch: mocks.collabPeopleSearch,
  collabLinkSharingSet: mocks.collabLinkSharingSet,
  collabStopSharing: mocks.collabStopSharing,
  collabTransferOwnership: mocks.collabTransferOwnership,
  collabLeaveProject: mocks.collabLeaveProject,
  collabServersList: mocks.collabServersList,
  collabServerProbe: mocks.collabServerProbe,
  collabServerSignIn: mocks.collabServerSignIn,
  collabServerSignInCancel: mocks.collabServerSignInCancel,
}));

vi.mock("@/store/copy-into-library", () => ({ copyIntoLibrary: mocks.copyIntoLibrary }));

import { ShareDialog } from "./ShareDialog";

const share = enCollab.share;
const manage = enCollab.manage;
const roles = enCollab.projectRoles;
const refreshProjects = vi.fn(async () => undefined);
const refreshShare = vi.fn(async () => undefined);
const refreshMembers = vi.fn(async () => undefined);
let progress: ((payload: CollabShareProgress) => void) | null = null;
const unlistenProgress = vi.fn();

function openDialog(projectId = "grant") {
  useShareDialog.setState({ projectId, fromCopy: false });
  return render(<ShareDialog projectId={projectId} />);
}

beforeAll(async () => {
  await loadNamespace("collab");
  allowRadixSelect();
});

beforeEach(() => {
  vi.clearAllMocks();
  progress = null;
  mocks.onCollabShareProgress.mockImplementation(async (handler: (payload: CollabShareProgress) => void) => {
    progress = handler;
    return unlistenProgress;
  });
  mocks.collabServersList.mockResolvedValue([server({ account: account({ account_id: BOB_ID }) })]);
  useCollabStore.setState({ servers: [], status: "idle", loadError: null, pending: {} });
  useFilesStore.setState({ projectId: "grant", projects: [libraryProject()], refreshProjects });
  useCollabLiveStore.setState({ projectId: "grant", share: null, refreshShare, refreshMembers });
});

afterEach(() => {
  useShareDialog.setState({ projectId: null, fromCopy: false, sharing: false });
});

describe("ShareDialog before sharing", () => {
  it("checks the project on the only signed-in server, shares it with progress, then lets the owner add people", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck({ renamed: ["Figure:1.png"] }));
    let finish: (value: unknown) => void = () => undefined;
    mocks.collabShareProject.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    mocks.collabProjectSummary.mockResolvedValue(projectSummary());
    mocks.collabMembersList.mockResolvedValue([projectMember(BOB, "owner")]);
    const user = userEvent.setup();
    openDialog();

    expect(await screen.findByRole("heading", { name: share.title })).toBeInTheDocument();
    expect(await screen.findByText(fill(share.disclosure, { server: "Smith Lab" }))).toBeInTheDocument();
    expect(mocks.collabShareCheck).toHaveBeenCalledWith("grant", SERVER_ID);
    expect(screen.getByText(share.files).nextSibling).toHaveTextContent("12");
    expect(screen.getByText(share.size).nextSibling).toHaveTextContent("3");
    expect(screen.getByText(share.excluded)).toBeInTheDocument();
    expect(screen.getByText("main.pdf")).toBeInTheDocument();
    expect(screen.getByText(share.renamed)).toBeInTheDocument();
    expect(screen.getByText("Figure:1.png")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: share.start }));
    expect(mocks.collabShareProject).toHaveBeenCalledWith("grant", SERVER_ID, false);
    await waitFor(() => expect(progress).not.toBeNull());
    progress?.({ projectId: "other", done: 9, total: 9 });
    progress?.({ projectId: "grant", done: 3, total: 12 });
    expect(await screen.findByText(fill(share.uploading, { done: "3", total: "12" }))).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");

    finish(shareInfo());
    expect(await screen.findByText(fill(manage.sharedOn, { server: "Smith Lab" }))).toBeInTheDocument();
    expect(await screen.findByRole("textbox", { name: manage.add.label })).toBeInTheDocument();
    expect(screen.queryByTestId("collab-share-trust")).toBeNull();
    expect(refreshProjects).toHaveBeenCalled();
    expect(refreshShare).toHaveBeenCalled();
    expect(unlistenProgress).toHaveBeenCalled();
  });

  it("refuses to share files over the size limit or a library in a synced folder", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck({ too_large: ["data/huge.csv"], cloud_synced: true }));
    openDialog();
    expect(await screen.findByText(fill(share.tooLarge, { size: "50" }))).toBeInTheDocument();
    expect(screen.getByText("data/huge.csv")).toBeInTheDocument();
    expect(screen.getByText(share.cloudSynced)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: share.start })).toBeDisabled();
  });

  it("explains a failed share and tries again", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    mocks.collabShareProject.mockRejectedValueOnce(collabError("unreachable")).mockResolvedValueOnce(shareInfo());
    mocks.collabProjectSummary.mockResolvedValue(projectSummary());
    mocks.collabMembersList.mockResolvedValue([projectMember(BOB, "owner")]);
    const user = userEvent.setup();
    openDialog();
    await user.click(await screen.findByRole("button", { name: share.start }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(share.failed);
    expect(alert).toHaveTextContent(enCollab.errors.unreachable);
    await user.click(screen.getByRole("button", { name: enCommon.actions.retry }));
    expect(await screen.findByText(fill(manage.sharedOn, { server: "Smith Lab" }))).toBeInTheDocument();
    expect(mocks.collabShareProject).toHaveBeenCalledTimes(2);
  });

  it("stays open while the files upload, so the upload can't be lost or started twice", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    let finish: (value: unknown) => void = () => undefined;
    mocks.collabShareProject.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    mocks.collabProjectSummary.mockResolvedValue(projectSummary());
    mocks.collabMembersList.mockResolvedValue([projectMember(BOB, "owner")]);
    const user = userEvent.setup();
    openDialog();
    await user.click(await screen.findByRole("button", { name: share.start }));
    await waitFor(() => expect(useShareDialog.getState().sharing).toBe(true));

    const dialog = screen.getByRole("dialog");
    const header = within(dialog).getByRole("button", { name: enCommon.actions.close });
    expect(header).toBeDisabled();
    fireEvent.mouseDown(screen.getByLabelText(enCommon.actions.close, { selector: "button[aria-hidden]" }));
    await user.keyboard("{Escape}");
    useShareDialog.getState().close();
    expect(useShareDialog.getState().projectId).toBe("grant");
    expect(screen.getByRole("button", { name: enCommon.actions.cancel })).toBeDisabled();

    finish(shareInfo());
    expect(await screen.findByText(fill(manage.sharedOn, { server: "Smith Lab" }))).toBeInTheDocument();
    expect(useShareDialog.getState().sharing).toBe(false);
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: enCommon.actions.close })).toBeEnabled();
    useShareDialog.getState().close();
    expect(useShareDialog.getState().projectId).toBeNull();
  });

  it("lets the dialog close again after a share fails", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    mocks.collabShareProject.mockRejectedValueOnce(collabError("unreachable"));
    const user = userEvent.setup();
    openDialog();
    await user.click(await screen.findByRole("button", { name: share.start }));
    await screen.findByRole("alert");
    expect(useShareDialog.getState().sharing).toBe(false);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: enCommon.actions.close }));
    expect(useShareDialog.getState().projectId).toBeNull();
  });

  it("says another share of the project is still running without calling it a failure", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    mocks.collabShareProject.mockRejectedValueOnce(collabError("share_in_progress"));
    const user = userEvent.setup();
    openDialog();
    await user.click(await screen.findByRole("button", { name: share.start }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(enCollab.errors.share_in_progress);
    expect(alert).not.toHaveTextContent(share.failed);
  });

  it("points to Collaboration settings when no server is signed in", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabServersList.mockResolvedValue([signedOutServer()]);
    const user = userEvent.setup();
    openDialog();
    expect(await screen.findByText(share.noServers)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: share.addOleafly })).toBeNull();
    await user.click(screen.getByRole("button", { name: share.openSettings }));
    expect(useSettingsStore.getState().settingsInitialSection).toBe("collaboration");
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
    expect(useShareDialog.getState().projectId).toBeNull();
    expect(mocks.collabShareCheck).not.toHaveBeenCalled();
  });

  it("adds the Oleafly server in one click when there is no server yet, then goes on to sharing", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabServersList.mockResolvedValue([]);
    mocks.collabServerProbe.mockResolvedValue(capabilities({ name: OLEAFLY_SERVER.name }));
    mocks.collabServerSignIn.mockResolvedValue(server({ url: OLEAFLY_SERVER.url, name: OLEAFLY_SERVER.name }));
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    useSettingsStore.setState({ settingsOpen: false });
    const user = userEvent.setup();
    openDialog();
    expect(await screen.findByText(share.noServersYet)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: share.openSettings })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: share.addOleafly }));
    expect(mocks.collabServerProbe).toHaveBeenCalledWith(OLEAFLY_SERVER.url);
    const continueWith = fill(enCollab.addServer.continueWith, { provider: "GitHub" });
    await user.click(await screen.findByRole("button", { name: continueWith }));
    expect(mocks.collabServerSignIn).toHaveBeenCalledWith(OLEAFLY_SERVER.url, "github", undefined);
    await user.click(await screen.findByRole("button", { name: enCollab.addServer.done }));
    expect(await screen.findByText(fill(share.disclosure, { server: OLEAFLY_SERVER.name }))).toBeInTheDocument();
    expect(mocks.collabShareCheck).toHaveBeenCalledWith("grant", SERVER_ID);
    expect(screen.queryByRole("dialog", { name: fill(enCollab.addServer.doneTitle, { server: OLEAFLY_SERVER.name }) })).toBeNull();
    expect(useSettingsStore.getState().settingsOpen).toBe(false);
  });

  it("copies an opened folder into Oleafly first, then continues with the copy", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.copyIntoLibrary.mockResolvedValue("grant-copy");
    useFilesStore.setState({
      projects: [
        libraryProject({ location: { kind: "linked", display_path: "~/Papers/grant", availability: "ok" } }),
      ],
    });
    const user = userEvent.setup();
    openDialog();
    expect(await screen.findByText(share.linked)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: share.start })).toBeNull();
    await user.click(screen.getByRole("button", { name: share.copyAndShare }));
    expect(mocks.copyIntoLibrary).toHaveBeenCalledWith("grant", "Grant proposal", { openAfterCopy: true });
    await waitFor(() => expect(useShareDialog.getState()).toMatchObject({ projectId: "grant-copy", fromCopy: true }));
  });

  it("tells the person to edit the copy once it continues", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    useShareDialog.setState({ projectId: "grant", fromCopy: true });
    render(<ShareDialog projectId="grant" />);
    expect(await screen.findByText(share.editCopy)).toBeInTheDocument();
  });
});

describe("ShareDialog once shared", () => {
  const owner = projectMember(BOB, "owner");
  const alice = projectMember(person(), "editor");

  beforeEach(() => {
    mocks.collabShareInfo.mockResolvedValue(shareInfo());
    mocks.collabProjectSummary.mockResolvedValue(projectSummary());
    mocks.collabMembersList.mockResolvedValue([owner, alice]);
  });

  it("lists everyone with access and lets the owner change a role or remove someone", async () => {
    mocks.collabMemberSet.mockResolvedValue(projectMember(person(), "viewer"));
    mocks.collabMemberRemove.mockResolvedValue(undefined);
    const user = userEvent.setup();
    openDialog();
    const list = await screen.findByRole("list", { name: manage.people });
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Bob Smith");
    expect(rows[0]).toHaveTextContent(manage.you);
    expect(rows[0]).toHaveTextContent(roles.owner);
    expect(rows[1]).toHaveTextContent("alice@uni.edu");
    expect(screen.queryByTestId("collab-share-trust")).toBeNull();

    await chooseOption(user, fill(manage.roleLabel, { name: "Alice Chen" }), roles.viewer);
    expect(mocks.collabMemberSet).toHaveBeenCalledWith("grant", alice.person.account_id, "viewer");
    await waitFor(() => expect(refreshMembers).toHaveBeenCalled());

    await user.click(screen.getByRole("button", { name: fill(manage.removeNamed, { name: "Alice Chen" }) }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent(fill(manage.removeConfirm.title, { name: "Alice Chen" }));
    await user.click(within(confirm).getByRole("button", { name: manage.removeConfirm.confirm }));
    expect(mocks.collabMemberRemove).toHaveBeenCalledWith("grant", alice.person.account_id);
    await waitFor(() => expect(screen.queryByText("Alice Chen")).toBeNull());
  });

  it("hands the project to someone who can own it and keeps the owner as an editor", async () => {
    const guest = projectMember({ ...CAROL, guest: true }, "viewer");
    const away = projectMember(person({ account_id: "away", display_name: "Dan Away", active: false }), "editor");
    mocks.collabMembersList.mockResolvedValue([owner, alice, guest, away]);
    mocks.collabProjectSummary.mockResolvedValue(projectSummary({ can_transfer: true }));
    mocks.collabTransferOwnership
      .mockRejectedValueOnce(collabError("new_owner_full"))
      .mockResolvedValueOnce(projectSummary({ role: "editor", owner: alice.person }));
    const user = userEvent.setup();
    openDialog();

    await user.click(await screen.findByRole("button", { name: manage.transfer.button }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(fill(manage.transfer.title, { name: "Grant proposal" }));
    const confirm = within(dialog).getByRole("button", { name: manage.transfer.confirm });
    expect(confirm).toBeDisabled();
    expect(within(dialog).getAllByRole("radio")).toHaveLength(1);
    await user.click(within(dialog).getByRole("radio", { name: /Alice Chen/ }));
    await user.click(confirm);
    expect(await within(dialog).findByText(enCollab.errors.new_owner_full)).toBeInTheDocument();

    await user.click(confirm);
    expect(mocks.collabTransferOwnership).toHaveBeenLastCalledWith("grant", alice.person.account_id);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(refreshMembers).toHaveBeenCalled();
    expect(refreshShare).toHaveBeenCalled();
    expect(mocks.collabMembersList).toHaveBeenCalledTimes(2);
  });

  it("says who could own the project when nobody can yet, and offers no transfer on an older server", async () => {
    mocks.collabProjectSummary.mockResolvedValue(projectSummary({ can_transfer: true }));
    mocks.collabMembersList.mockResolvedValue([owner, projectMember({ ...CAROL, guest: true }, "viewer")]);
    const user = userEvent.setup();
    const { unmount } = openDialog();
    await user.click(await screen.findByRole("button", { name: manage.transfer.button }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(fill(manage.transfer.nobody, { server: "Smith Lab" }));
    await user.click(within(dialog).getByRole("button", { name: enCommon.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    unmount();

    mocks.collabProjectSummary.mockResolvedValue(projectSummary());
    openDialog();
    await screen.findByRole("list", { name: manage.people });
    expect(screen.queryByRole("button", { name: manage.transfer.button })).toBeNull();
  });

  it("finds people in the directory and adds them with the chosen role", async () => {
    mocks.collabPeopleSearch.mockResolvedValue([CAROL]);
    mocks.collabMemberSet.mockResolvedValue(projectMember(CAROL, "viewer"));
    const user = userEvent.setup();
    openDialog();
    const field = await screen.findByRole("textbox", { name: manage.add.label });
    await chooseOption(user, manage.add.roleLabel, roles.viewer);
    await user.type(field, "car");
    await waitFor(() => expect(mocks.collabPeopleSearch).toHaveBeenCalledWith("grant", "car"));
    await user.click(await screen.findByRole("button", { name: fill(manage.add.addNamed, { name: "Carol Diaz" }) }));
    expect(mocks.collabMemberSet).toHaveBeenCalledWith("grant", CAROL.account_id, "viewer");
    const list = screen.getByRole("list", { name: manage.people });
    expect(await within(list).findByText("Carol Diaz")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: manage.add.label })).toHaveValue("");
  });

  it("says when nobody matches", async () => {
    mocks.collabPeopleSearch.mockResolvedValue([]);
    const user = userEvent.setup();
    openDialog();
    await user.type(await screen.findByRole("textbox", { name: manage.add.label }), "zed");
    expect(await screen.findByText(fill(manage.add.noResultsTryEmail, { server: "Smith Lab" }))).toBeInTheDocument();
  });

  it("copies the link and turns link sharing on with a role", async () => {
    mocks.collabLinkSharingSet.mockResolvedValue(projectSummary({ link_sharing: true, link_role: "viewer" }));
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    openDialog();
    await user.click(await screen.findByRole("button", { name: manage.link.copy }));
    expect(writeText).toHaveBeenCalledWith(shareInfo().link);
    expect(await screen.findByText(manage.link.copied)).toBeInTheDocument();

    const toggle = screen.getByRole("switch", { name: manage.link.sharing });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    expect(mocks.collabLinkSharingSet).toHaveBeenCalledWith("grant", true, "viewer");
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByRole("combobox", { name: manage.link.roleLabel })).toHaveTextContent(roles.viewer);
  });

  it("explains when the server does not allow link sharing", async () => {
    mocks.collabLinkSharingSet.mockRejectedValue(collabError("server"));
    const user = userEvent.setup();
    openDialog();
    await user.click(await screen.findByRole("switch", { name: manage.link.sharing }));
    expect(await screen.findByRole("alert")).toHaveTextContent(enCollab.errors.server);
    expect(screen.getByRole("switch", { name: manage.link.sharing })).toHaveAttribute("aria-checked", "false");
  });

  it("stops sharing after the owner confirms", async () => {
    mocks.collabStopSharing.mockResolvedValue(undefined);
    const user = userEvent.setup();
    openDialog();
    await user.click(await screen.findByRole("button", { name: manage.stop }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent(manage.stopConfirm.description);
    await user.click(within(confirm).getByRole("button", { name: manage.stopConfirm.confirm }));
    expect(mocks.collabStopSharing).toHaveBeenCalledWith("grant");
    await waitFor(() => expect(useShareDialog.getState().projectId).toBeNull());
    expect(refreshProjects).toHaveBeenCalled();
    expect(refreshShare).toHaveBeenCalled();
  });

  it("lets an editor read the list and leave, but not change anyone", async () => {
    mocks.collabShareInfo.mockResolvedValue(shareInfo({ role: "editor", account_id: alice.person.account_id }));
    mocks.collabProjectSummary.mockResolvedValue(projectSummary({ role: "editor" }));
    mocks.collabLeaveProject.mockResolvedValue(undefined);
    const user = userEvent.setup();
    openDialog();
    const list = await screen.findByRole("list", { name: manage.people });
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent(manage.you);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("textbox", { name: manage.add.label })).toBeNull();
    expect(screen.queryByRole("switch", { name: manage.link.sharing })).toBeNull();
    expect(screen.queryByRole("button", { name: manage.stop })).toBeNull();
    await user.click(screen.getByRole("button", { name: manage.leave }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: manage.leaveConfirm.confirm }));
    expect(mocks.collabLeaveProject).toHaveBeenCalledWith("grant");
    await waitFor(() => expect(useShareDialog.getState().projectId).toBeNull());
  });

  it("offers a retry when the list cannot load", async () => {
    mocks.collabMembersList.mockRejectedValueOnce(collabError("unauthorized")).mockResolvedValue([owner, alice]);
    const user = userEvent.setup();
    openDialog();
    expect(await screen.findByText(manage.loadFailed)).toBeInTheDocument();
    expect(screen.getByText(enCollab.errors.unauthorized)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: enCommon.actions.retry }));
    expect(await screen.findByRole("list", { name: manage.people })).toBeInTheDocument();
  });
});

describe("ShareDialog for a note", () => {
  it("describes sharing a note without the project's build and PDF wording", async () => {
    useFilesStore.setState({
      projectId: null,
      projects: [libraryProject({ id: "note-1", name: "Reading notes", main_doc: "note.md", kind: "note" })],
      refreshProjects,
    });
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    openDialog("note-1");

    expect(await screen.findByRole("heading", { name: share.noteTitle })).toBeInTheDocument();
    expect(screen.getByText(share.noteDescription)).toBeInTheDocument();
    expect(screen.queryByText(share.description)).not.toBeInTheDocument();
    expect(await screen.findByText(share.noteExcluded)).toBeInTheDocument();
    expect(screen.queryByText(share.excluded)).not.toBeInTheDocument();
  });
});

describe("ShareDialog for a project linked to Overleaf", () => {
  const linked = { server: "https://www.overleaf.com", remoteId: "ov1", signedIn: true, paused: false };

  let uninstall: () => void = () => undefined;

  beforeEach(() => {
    uninstall = installOverleafLiveActions({ pause: vi.fn(), resume: vi.fn(), unlink: mocks.unlinkOverleaf });
  });

  afterEach(() => {
    uninstall();
    useLiveBackend.setState({ projectId: null, backend: null, overleaf: null, pendingPaths: [] });
    useSettingsStore.getState().setOverleafLive(false);
  });

  it("explains why sharing is off and unlinks the project from Overleaf", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.unlinkOverleaf.mockImplementation(async () => {
      useLiveBackend.setState({ overleaf: null });
    });
    useLiveBackend.setState({ projectId: "grant", backend: null, overleaf: linked });
    openDialog();
    const notice = await screen.findByTestId("collab-share-overleaf-linked");
    expect(within(notice).getByText(enCollab.errors.overleaf_linked)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(notice).getByRole("button", { name: share.unlinkOverleaf }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent(share.unlinkOverleafDescription);
    expect(mocks.unlinkOverleaf).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: share.unlinkOverleaf }));
    expect(mocks.unlinkOverleaf).toHaveBeenCalledWith("grant");
    await waitFor(() => expect(screen.queryByTestId("collab-share-overleaf-linked")).toBeNull());
  });

  it("keeps the link when the unlink question is cancelled", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    useLiveBackend.setState({ projectId: "grant", backend: null, overleaf: linked });
    openDialog();
    const notice = await screen.findByTestId("collab-share-overleaf-linked");
    const user = userEvent.setup();
    await user.click(within(notice).getByRole("button", { name: share.unlinkOverleaf }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /^Cancel/ }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mocks.unlinkOverleaf).not.toHaveBeenCalled();
    expect(screen.getByTestId("collab-share-overleaf-linked")).toBeInTheDocument();
  });

  it("says why when unsent Overleaf work stops the unlink", async () => {
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.unlinkOverleaf.mockRejectedValue(collabError("overleaf_unsent"));
    useLiveBackend.setState({ projectId: "grant", backend: null, overleaf: linked });
    openDialog();
    const notice = await screen.findByTestId("collab-share-overleaf-linked");
    const user = userEvent.setup();
    await user.click(within(notice).getByRole("button", { name: share.unlinkOverleaf }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: share.unlinkOverleaf }));
    expect(await within(notice).findByText(enCollab.errors.overleaf_unsent)).toBeInTheDocument();
  });

  it("fails the unlink instead of reporting it done when live editing isn't running", async () => {
    uninstall();
    mocks.collabShareInfo.mockResolvedValue(null);
    useLiveBackend.setState({ projectId: "grant", backend: null, overleaf: linked });
    openDialog();
    const notice = await screen.findByTestId("collab-share-overleaf-linked");
    const user = userEvent.setup();
    await user.click(within(notice).getByRole("button", { name: share.unlinkOverleaf }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: share.unlinkOverleaf }));
    expect(await within(notice).findByText(enCollab.errors.internal)).toBeInTheDocument();
    expect(screen.getByTestId("collab-share-overleaf-linked")).toBeInTheDocument();
  });

  it("tells the server sharing step whether live editing with Overleaf is on", async () => {
    useSettingsStore.getState().setOverleafLive(true);
    mocks.collabShareInfo.mockResolvedValue(null);
    mocks.collabShareCheck.mockResolvedValue(shareCheck());
    mocks.collabShareProject.mockRejectedValue(collabError("overleaf_linked"));
    openDialog();
    await userEvent.setup().click(await screen.findByRole("button", { name: share.start }));
    await waitFor(() => expect(mocks.collabShareProject).toHaveBeenCalledWith("grant", SERVER_ID, true));
  });
});
