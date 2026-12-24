import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ setFocus: vi.fn() }),
}));

import {
  cancelQuitFlush,
  checkpointDelete,
  checkpointExport,
  checkpointFiles,
  checkpointImport,
  checkpointInspect,
  checkpointKeepLatest,
  checkpointList,
  checkpointReset,
  checkpointRestore,
  checkpointRevealStore,
  checkpointReadText,
  checkpointSave,
  checkpointSaveFile,
  checkpointStats,
  checkpointVerify,
  confirmQuitFlush,
  createFile,
  detectBrowserCookieSources,
  gitAbortMerge,
  gitCheckoutBranch,
  gitCommitAmend,
  gitContinueMerge,
  gitCreateBranch,
  gitDiscardPaths,
  gitFetch,
  gitInitialize,
  gitIsInitialized,
  gitPreparePublish,
  gitPublishPreflight,
  gitResolveConflict,
  gitSetRemote,
  gitStagePaths,
  gitStashPop,
  gitStashPush,
  gitUnstagePaths,
  gitWorkspaceSnapshot,
  importDocument,
  importBrowserCookies,
  isFileConflictError,
  mcpAgentToolCall,
  mcpAgentToolAuthorize,
  mcpAgentToolsList,
  mcpImportSource,
  mcpServerAdd,
  mcpServerRemove,
  mcpServerSetEnabled,
  mcpServersList,
  mcpServerUpdate,
  mcpServerUpdateValidated,
  mcpServerValidate,
  pdfSyncApplyToProjects,
  pdfSyncNoteSaved,
  pdfSyncProjects,
  pdfSyncSet,
  pdfSyncSetDefault,
  pdfSyncStatus,
  projectFolderStatus,
  projectTrustState,
  renameFile,
  revokeFolderTrust,
  trustFolder,
  validateCompileFingerprint,
} from "./tauri";

beforeEach(() => {
  mocks.invoke.mockReset();
});

describe("createFile bridge", () => {
  it("returns the created path and generation", async () => {
    mocks.invoke.mockResolvedValue({ status: "created", path: "notes (2).tex", generation: 4 });

    const result = await createFile("project", "notes.tex", false, "keep_both");

    expect(result).toEqual({ path: "notes (2).tex", generation: 4 });
    expect(mocks.invoke).toHaveBeenCalledWith("create_file", {
      projectId: "project",
      path: "notes.tex",
      isDir: false,
      conflictStrategy: "keep_both",
      expectedGeneration: undefined,
    });
  });

  it("raises a structured conflict error carrying the suggestion", async () => {
    mocks.invoke.mockResolvedValue({
      status: "conflict",
      destination: "notes.tex",
      suggested_destination: "notes (2).tex",
      generation: 0,
    });

    const failure = await createFile("project", "notes.tex", false).catch((error) => error);

    expect(isFileConflictError(failure)).toBe(true);
    expect(failure.suggestedDestination).toBe("notes (2).tex");
  });
});

describe("renameFile bridge", () => {
  it("raises the same conflict error shape as create", async () => {
    mocks.invoke.mockResolvedValue({
      status: "conflict",
      destination: "b.tex",
      suggested_destination: "b (2).tex",
      generation: 0,
    });

    const failure = await renameFile("project", "a.tex", "b.tex").catch((error) => error);

    expect(isFileConflictError(failure)).toBe(true);
  });

  it("answers the path the file landed at", async () => {
    mocks.invoke.mockResolvedValue({ status: "renamed", path: "chapters/b.tex", generation: 4 });

    await expect(renameFile("project", "a.tex", "chapters/b.tex", "keep_both", 3)).resolves.toBe("chapters/b.tex");
    expect(mocks.invoke).toHaveBeenCalledWith("rename_file", {
      projectId: "project",
      from: "a.tex",
      to: "chapters/b.tex",
      conflictStrategy: "keep_both",
      expectedGeneration: 3,
    });
  });
});

describe("quit and fingerprint bridges", () => {
  it("passes the restart intent through confirm_quit_flush", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await confirmQuitFlush(true);
    expect(mocks.invoke).toHaveBeenCalledWith("confirm_quit_flush", { restart: true });

    await cancelQuitFlush();
    expect(mocks.invoke).toHaveBeenCalledWith("cancel_quit_flush");
  });

  it("forwards fingerprint validation and returns null verbatim", async () => {
    mocks.invoke.mockResolvedValue(null);
    await expect(validateCompileFingerprint("project", "main.tex")).resolves.toBeNull();
    expect(mocks.invoke).toHaveBeenCalledWith("validate_compile_fingerprint", {
      projectId: "project",
      mainDoc: "main.tex",
    });
  });
});

describe("document import bridge", () => {
  it("passes the selected document path to the native converter", async () => {
    mocks.invoke.mockResolvedValue("converted-project");

    await expect(importDocument("/tmp/paper.md")).resolves.toBe(
      "converted-project",
    );
    expect(mocks.invoke).toHaveBeenCalledWith("import_document", {
      path: "/tmp/paper.md",
      target: null,
    });
  });
});

describe("browser cookie import bridge", () => {
  it("uses the dedicated detection command", async () => {
    mocks.invoke.mockResolvedValue([]);
    await detectBrowserCookieSources();

    expect(mocks.invoke).toHaveBeenCalledWith("detect_browser_cookie_sources");
  });

  it("carries the reviewed confirmation to the native boundary", async () => {
    mocks.invoke.mockResolvedValue({
      imported: 4,
      browserName: "Google Chrome",
      profileName: "Default",
      domain: "example.com",
    });
    await importBrowserCookies({
      browser: "chrome",
      profile: "Default",
      domain: "example.com",
    });

    expect(mocks.invoke).toHaveBeenCalledWith("import_browser_cookies", {
      request: {
        browser: "chrome",
        profile: "Default",
        domain: "example.com",
        confirmed: true,
      },
    });
  });
});

describe("PDF sync bridge", () => {
  it("routes the setting and the saved-file note to the backend", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await pdfSyncStatus("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("pdf_sync_status", { projectId: "project" });

    await pdfSyncSet("project", true, "pdf-v1:1:aa");
    expect(mocks.invoke).toHaveBeenLastCalledWith("pdf_sync_set", {
      projectId: "project",
      enabled: true,
      outputId: "pdf-v1:1:aa",
    });

    await pdfSyncSet("project", true, null, true);
    expect(mocks.invoke).toHaveBeenLastCalledWith("pdf_sync_set", {
      projectId: "project",
      enabled: true,
      outputId: null,
      page: true,
    });

    await pdfSyncSetDefault(false);
    expect(mocks.invoke).toHaveBeenLastCalledWith("pdf_sync_set_default", { enabled: false });

    await pdfSyncProjects();
    expect(mocks.invoke).toHaveBeenLastCalledWith("pdf_sync_projects");

    await pdfSyncApplyToProjects(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith("pdf_sync_apply_to_projects", { enabled: true });

    await pdfSyncNoteSaved("project", "Thesis.pdf");
    expect(mocks.invoke).toHaveBeenLastCalledWith("pdf_sync_note_saved", {
      projectId: "project",
      path: "Thesis.pdf",
    });
  });
});

describe("Checkpoints bridge", () => {
  it("routes reads, verification, and restore through the shared desktop port", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await checkpointList("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_list", {
      projectId: "project",
    });

    await checkpointStats("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_stats", {
      projectId: "project",
    });

    await checkpointVerify("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_verify", {
      projectId: "project",
    });

    await checkpointRestore("project", "root-1", 42);
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_restore", {
      projectId: "project",
      snapshotRoot: "root-1",
      expectedGeneration: 42,
    });
  });

  it("routes retention and encrypted archives through their native handlers", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await checkpointDelete("project", "root-1");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_delete", {
      projectId: "project",
      snapshotRoot: "root-1",
    });

    await checkpointKeepLatest("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_keep_latest", {
      projectId: "project",
    });

    await checkpointReset("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_reset", {
      projectId: "project",
    });

    await checkpointExport("project", "/tmp/history.checkpoints", "password");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_export", {
      projectId: "project",
      dest: "/tmp/history.checkpoints",
      password: "password",
    });

    await checkpointImport("project", "/tmp/history.checkpoints", "password");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_import", {
      projectId: "project",
      source: "/tmp/history.checkpoints",
      password: "password",
    });
  });

  it("routes inspection, file listing, and reveal", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await checkpointFiles("project", "root-1");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_files", {
      projectId: "project",
      snapshotRoot: "root-1",
    });

    await checkpointSaveFile("project", "root-1", "Thesis.pdf", "/tmp/Thesis.pdf");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_save_file", {
      projectId: "project",
      snapshotRoot: "root-1",
      path: "Thesis.pdf",
      dest: "/tmp/Thesis.pdf",
    });

    await checkpointReadText("note", "root-1", "note.md");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_read_text", {
      projectId: "note",
      snapshotRoot: "root-1",
      path: "note.md",
    });

    await checkpointSave("note");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_save", { projectId: "note", text: null });
    await checkpointSave("note", "Before");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_save", { projectId: "note", text: "Before" });

    await checkpointInspect("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_inspect", {
      projectId: "project",
    });

    await checkpointRevealStore("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("checkpoint_reveal_store", {
      projectId: "project",
    });
  });
});

describe("explicit Git setup bridge", () => {
  it("routes observation, initialization, and publish preparation separately", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await gitIsInitialized("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_is_initialized", {
      projectId: "project",
    });

    await gitInitialize("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_initialize", {
      projectId: "project",
    });

    await gitPreparePublish("project", "Initial commit");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_prepare_publish", {
      projectId: "project",
      message: "Initial commit",
      allowTrackedSecrets: [],
    });

    await gitPreparePublish("project", "Initial commit", { allowTrackedSecrets: [".env"] });
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_prepare_publish", {
      projectId: "project",
      message: "Initial commit",
      allowTrackedSecrets: [".env"],
    });

    await gitPublishPreflight("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_publish_preflight", {
      projectId: "project",
    });
  });
});

describe("source control workflow bridges", () => {
  it("routes the coherent snapshot and exact-path index operations", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await gitWorkspaceSnapshot("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_workspace_snapshot", {
      projectId: "project",
    });

    await gitStagePaths("project", ["paper.tex", "figures/result.png"]);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_stage_paths", {
      projectId: "project",
      paths: ["paper.tex", "figures/result.png"],
    });

    await gitUnstagePaths("project", ["paper.tex"]);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_unstage_paths", {
      projectId: "project",
      paths: ["paper.tex"],
    });

    await gitDiscardPaths("project", ["notes.md"], 17);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_discard_paths", {
      projectId: "project",
      paths: ["notes.md"],
      expectedGeneration: 17,
    });
  });

  it("routes commit, remote, branch, and stash actions", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await gitCommitAmend("project", "Clarify the result");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_commit_amend", {
      projectId: "project",
      message: "Clarify the result",
    });

    await gitFetch("project");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_fetch", {
      projectId: "project",
    });

    await gitCreateBranch("project", "analysis/revision");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_create_branch", {
      projectId: "project",
      branch: "analysis/revision",
    });

    await gitCheckoutBranch("project", "main", 18);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_checkout_branch", {
      projectId: "project",
      branch: "main",
      expectedGeneration: 18,
    });

    await gitStashPush("project", 18);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_stash_push", {
      projectId: "project",
      expectedGeneration: 18,
    });

    await gitStashPop("project", 19);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_stash_pop", {
      projectId: "project",
      expectedGeneration: 19,
    });
  });

  it("routes merge recovery with the current project generation", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await gitResolveConflict("project", "paper.tex", "incoming", 20);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_resolve_conflict", {
      projectId: "project",
      path: "paper.tex",
      resolution: "incoming",
      expectedGeneration: 20,
    });

    await gitContinueMerge("project", 21);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_continue_merge", {
      projectId: "project",
      expectedGeneration: 21,
    });

    await gitAbortMerge("project", 21);
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_abort_merge", {
      projectId: "project",
      expectedGeneration: 21,
    });
  });
});

describe("MCP server management bridge", () => {
  const server = {
    name: "filesystem",
    enabled: true,
    transport: "stdio" as const,
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp/docs"],
    env: { NODE_ENV: "production" },
  };

  it("requests read-only server candidates for one supported source", async () => {
    mocks.invoke.mockResolvedValue([]);

    await mcpImportSource("cursor");

    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_import_source", {
      sourceTool: "cursor",
    });
  });

  it("uses the dedicated list, add, and update commands", async () => {
    mocks.invoke.mockResolvedValue({
      config: server,
      validation: {
        name: server.name,
        status: "connected",
        tool_count: 1,
        tools: [{ name: "read_file", description: "Read a file" }],
        error: null,
      },
    });

    await mcpServersList();
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_servers_list");

    await mcpServerAdd(server);
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_server_add", { server });

    await mcpServerUpdate("old-filesystem", server);
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_server_update", {
      originalName: "old-filesystem",
      server,
    });

    await mcpServerUpdateValidated("old-filesystem", server);
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_server_update_validated", {
      originalName: "old-filesystem",
      server,
    });
  });

  it("uses server names for validate, enable, and remove commands", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await mcpServerValidate("filesystem");
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_server_validate", {
      name: "filesystem",
    });

    await mcpServerSetEnabled("filesystem", false);
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_server_set_enabled", {
      name: "filesystem",
      enabled: false,
    });

    await mcpServerRemove("filesystem");
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_server_remove", {
      name: "filesystem",
    });
  });

  it("lists, authorizes, and calls a discovered raw agent tool handle", async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await mcpAgentToolsList();
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_agent_tools_list");

    await mcpAgentToolAuthorize(
      "project-1",
      "filesystem",
      "read_file",
      { path: "paper.tex" },
      "run-1",
    );
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_agent_tool_authorize", {
      projectId: "project-1",
      server: "filesystem",
      toolHandle: "read_file",
      arguments: { path: "paper.tex" },
      runId: "run-1",
    });

    await mcpAgentToolCall(
      "project-1",
      "filesystem",
      "read_file",
      { path: "paper.tex" },
      "run-1",
      "approval-1",
    );
    expect(mocks.invoke).toHaveBeenLastCalledWith("mcp_agent_tool_call", {
      projectId: "project-1",
      server: "filesystem",
      toolHandle: "read_file",
      arguments: { path: "paper.tex" },
      runId: "run-1",
      approvalToken: "approval-1",
    });
  });
});

describe("remote bridge", () => {
  it("sends an explicit replace decision with the remote", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await gitSetRemote("project", "https://github.com/owner/paper.git");
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_set_remote", {
      projectId: "project",
      url: "https://github.com/owner/paper.git",
      replace: false,
    });
    await gitSetRemote("project", "https://github.com/owner/paper.git", { replace: true });
    expect(mocks.invoke).toHaveBeenLastCalledWith("git_set_remote", {
      projectId: "project",
      url: "https://github.com/owner/paper.git",
      replace: true,
    });
  });
});

describe("folder trust bridge", () => {
  it("names the project and scope for each trust command", async () => {
    const trust = { trusted: false, source: null, parent: "papers", repository: null };
    mocks.invoke.mockResolvedValue(trust);
    await expect(projectTrustState("linked-1")).resolves.toEqual(trust);
    expect(mocks.invoke).toHaveBeenLastCalledWith("project_trust_state", {
      projectId: "linked-1",
    });
    await trustFolder("linked-1", "parent");
    expect(mocks.invoke).toHaveBeenLastCalledWith("trust_folder", {
      projectId: "linked-1",
      scope: "parent",
    });
    await revokeFolderTrust("linked-1");
    expect(mocks.invoke).toHaveBeenLastCalledWith("revoke_folder_trust", {
      projectId: "linked-1",
    });
  });
});

describe("opened folder bridge", () => {
  it("asks about the open project's folder by id only", async () => {
    mocks.invoke.mockResolvedValue({ read_only: true, synced_with: "icloud_drive" });
    await expect(projectFolderStatus("linked-1")).resolves.toEqual({
      read_only: true,
      synced_with: "icloud_drive",
    });
    expect(mocks.invoke).toHaveBeenLastCalledWith("project_folder_status", {
      projectId: "linked-1",
    });
  });
});
