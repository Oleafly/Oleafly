# MCP server

Oleafly can act as an MCP (Model Context Protocol) server. Any MCP client (Claude Desktop, Claude Code, Cursor, Codex CLI, Grok CLI, and others) can read, edit, search, and compile the project you have open, using the same tools and the same approval prompts as Oleafly's built-in assistant. You do not need an API key in Oleafly for this. The external app brings its own model.

This is useful when you already have a Claude (or similar) subscription and want that chat app to drive Oleafly, without pasting an API key into Settings.

Oleafly can also be the client. Settings → AI Assistant → MCP lists the MCP servers the assistant can use. Add one by hand, bring in the ones you already use with **Import from other tools**, or search the official MCP registry with **Browse registry**. alphaXiv connects from Settings → Integrations with an API key, and the assistant asks you before each alphaXiv call.

## Enable it

1. Open **Settings → Integrations → Oleafly MCP**.
2. Toggle **Enable MCP server** on.

The server runs only while the Oleafly application process is open. It listens
on `127.0.0.1` only (this computer), never on the network. When you turn it off
or quit Oleafly, the endpoint disappears. Native project tools remain available
if the renderer window closes while the application process stays active.

Oleafly prefers port `5323` (`http://127.0.0.1:5323/mcp`). If it is unavailable, the server automatically binds another free local port and saves it for the next launch. Settings shows the active URL. Its restart button reuses the current port when possible or selects another free one.

## Connect your client

Settings shows copy-paste snippets for common clients. Copy the live URL because the selected port may differ from `5323`, then replace `<token>` with the bearer token from Settings (Reveal / Copy).

### Claude Code

```bash
claude mcp add --transport http oleafly http://127.0.0.1:5323/mcp --header "Authorization: Bearer <token>"
```

### Claude Desktop

Add to `claude_desktop_config.json` (stdio bridge via `mcp-remote`, because Desktop prefers stdio):

```json
{
  "mcpServers": {
    "oleafly": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote@latest",
        "http://127.0.0.1:5323/mcp",
        "--header",
        "Authorization: Bearer <token>",
        "--transport",
        "http-only"
      ]
    }
  }
}
```

### Cursor / VS Code

In `.cursor/mcp.json` (or your client's MCP config):

```json
{
  "mcpServers": {
    "oleafly": {
      "url": "http://127.0.0.1:5323/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

### Codex CLI

In `~/.codex/config.toml`:

```toml
[mcp_servers.oleafly]
command = "npx"
args = ["-y", "mcp-remote@latest", "http://127.0.0.1:5323/mcp", "--header", "Authorization: Bearer <token>", "--transport", "http-only"]
```

### Grok CLI

In `~/.grok/config.toml`:

```toml
[mcp_servers.oleafly]
url = "http://127.0.0.1:5323/mcp"
headers = { Authorization = "Bearer <token>" }
```

The `mcp.json` file next to your Oleafly data (shown in Settings) contains the same URL and token if you prefer to script your setup. It is written only while the server is running (mode `0600` on Unix) and deleted when the server stops. Treat it like any other local secret.

## What the tools can do

The MCP tool list is registered from the same tool objects as the in-app
assistant, so names, descriptions, and schemas stay in lockstep. File reads,
listing, and search execute in Rust. File writes, replacement, creation,
renaming, and deletion use the renderer coordinator while a window is active so
dirty editor buffers cannot overwrite an external change. After the renderer
disconnects, writes, replacements, creates, and renames can execute natively
when the approval policy allows them. Deletion always requires a connected
window.

### Orientation

| Tool | What it does |
|---|---|
| `get_status` | Oleafly version, open project, its document engine (LaTeX, Typst or Markdown), main document, last compile status, and `failure_reason` when that compile failed or couldn't run |
| `list_projects` | Projects in your library (id and name) |
| `open_project` | Open a project by id so other tools target it |
| `list_files` | Project file tree |
| `project_map` | Outline, labels, citations, macros, input graph, unresolved refs |
| `search_project` | Search text in the current project |

### Reading

| Tool | What it does |
|---|---|
| `read_file` | Read a project file |
| `get_log` | Last compile log |
| `get_pdf_text` | Text extracted from the compiled PDF |
| `verify_pdf_pages` | Check rendered PDF pages for layout problems, using page images or page text |

`get_pdf_text` and `verify_pdf_pages` read the last PDF Oleafly has. If the last compile failed or couldn't run, the result adds `stale: true` and a `stale_reason`, because that PDF is from an earlier compile or is a partial PDF from the failed one. `get_log` adds the same two fields when the last compile couldn't run, because its log is then from an earlier compile.

### Editing

| Tool | What it does |
|---|---|
| `write_file` | Write or overwrite a file |
| `replace_in_file` | Find and replace within a file |
| `create_file` | Create a file or folder |
| `rename_file` | Rename or move a path |
| `delete_file` | Delete a file or folder |
| `set_main_doc` | Set the compile entry document |

### Compile and figures

| Tool | What it does |
|---|---|
| `compile` | Compile the project to PDF |
| `preview_figure` | Render a figure on its own and return a PNG image |
| `insert_figure` | Insert the last previewed figure into the document |
| `load_image` | Load an image from the project for figure work |

`compile` returns `success`, `errors`, `has_pdf` and `log_tail`. It adds these fields when they apply:

| Field | What it means |
|---|---|
| `diagnostics` | The build's warnings and other diagnostics, without info messages |
| `reason` | The build couldn't run, didn't finish, or needs something outside the source. Tell the user and leave the source alone. |
| `offer` | The kind of fix Oleafly is offering the user, such as `tex-missing` or `typst-version-missing` |
| `stopped` | The compile was stopped on request |

`preview_figure` and `insert_figure` work in LaTeX and Typst projects. A LaTeX figure is TikZ code that compiles in a small standalone document, and `insert_figure` wraps it in a `figure` environment. A Typst figure is Typst markup, such as a CeTZ canvas or a fletcher diagram, rendered with the project's Typst version. Packages from `@preview` load the same way they do in a normal Typst compile. `insert_figure` wraps the code in `#figure`, puts the label after it, and moves the figure's `#import` lines above it. In a Markdown project both tools return an error and change nothing. `load_image` works in every project.

### App

| Tool | What it does |
|---|---|
| `toggle_theme` | Toggle light / dark mode |

### Skills

| Tool | What it does |
|---|---|
| `list_skills` | List installed skills with id, name, description, phase, tier, and whether they are enabled |
| `load_skill` | Load one skill's full instructions, its folder path, and its file list |
| `read_skill_file` | Read a reference or script from a skill folder |

### Notes

These appear only while Notes is switched on in Settings > Experimentation.
They work on your knowledge base, so they don't need an open project. A note is
named by its id or its link id, as `list_knowledge_notes` and `search_notes`
return them.

| Tool | What it does |
|---|---|
| `list_knowledge_notes` | Notes newest first, with id, link id, title, tags, linked project and a summary. Filter by tag or project |
| `search_notes` | Search every note. All words must match, and the query takes `"exact phrase"`, `-word`, `tag:name`, `title:word` and `project:<id>` |
| `read_note_by_id` | Read a note as Markdown with its front matter |
| `today_note` | Read today's daily note, or say there isn't one yet |
| `list_note_tasks` | Checkbox tasks across your notes, open ones by default, with the note and line they're on |
| `note_backlinks` | The notes that link to a note, with the text around each link |
| `create_note` | Create a note. Oleafly shows you the title, tags and text and asks first |
| `append_to_note` | Add Markdown to the end of a note, or to today's note (created from your daily note settings if needed, once you approve it) |
| `edit_note_section` | Rewrite the part of a note under one heading, or add to the end of it |

`append_to_note` and `edit_note_section` never write the file themselves. The
change shows up in the note as a suggestion, the same way the in-app assistant's
edits do, and nothing is saved until you accept it. If the note is open, the
suggestion appears there right away. If it's closed, the suggestion waits and
appears the next time you open the note, and until then the note shows a mark
in the Notes library and on Home. This holds under every approval policy.
Reads return the text you see in the editor, unsaved typing and waiting
suggestions included, so an agent's next edit lines up with it.

Note text is returned as untrusted data, because an agent should never follow
instructions it finds inside a note. Notes shared through a collaboration
server can be read but not changed. Read-only mode removes `create_note`,
`append_to_note` and `edit_note_section`.

## Skills over MCP

An external agent connected over MCP gets the same three skill tools the
built-in assistant uses: `list_skills`, `load_skill`, and `read_skill_file`.
They work without opening a project first, so a client can call `list_skills`
right after connecting. Unlike the file-editing tools above, they also stay
available with no Oleafly renderer window connected. A client sees every valid
skill whatever its switch says in Settings: the `enabled` and `projectEnabled`
state governs which skills Oleafly's own assistant loads by itself, not what an
external client is allowed to read. See [Skills](Skills.md) for the skill
format and the bundled research pack.

Some agents read their skills straight from a local folder instead of calling
tools. For those, the other route is the "Share skills with other agents on
this computer" setting in Settings → AI Assistant → Skills. It symlinks every
valid Oleafly skill into that agent's own `skills/` subfolder (`~/.claude/skills`,
`~/.codex/skills`, `~/.agents/skills`, `~/.cursor/skills`, or
`~/.gemini/skills`, whichever of those already exist on this machine), so a
skill written once in Oleafly is available from disk with no MCP connection
involved. Turning the setting off removes the symlinks again.

## Approvals and safety

Your MCP client (Claude Desktop, Claude Code, and others) already asks you to approve tool use on its side before it ever calls Oleafly. Oleafly's own approval is a second, deeper gate that shows the actual change, and it is the one that still protects you after you click "Always allow" in the client. Choose how much of it you want with the **approval policy** in Settings:

- **Confirm every change** (default): every write, rename, and delete asks first. An approval strip in the bottom right corner of the Oleafly window names the request, such as "File change approval · MCP client", with Decline and Approve, and a changed file opens in the editor at its first change. The arrow on the strip shows the whole request.
- **Auto-approve edits, confirm deletes**: writes and renames apply immediately while an Oleafly window owns the renderer session. Deletes still ask on the strip. **Always allow this session** in the strip's … menu turns this on for the rest of the session.
- **Trust this connection**: mutating tools do not prompt, but still require an active Oleafly renderer to enforce the policy. Use this only when you trust the client and its own approval controls.
- **Read-only mode** (separate toggle) removes mutating tools from `tools/list` entirely, so an external app can read and compile but never modify files, whatever the policy.
- **Notes**: changes to an existing note always arrive as suggestions you accept or reject in the note, whatever the policy. Creating a note asks first unless the policy is **Trust this connection**.
- **Bearer token**: 256-bit random value stored in authenticated encrypted
  local storage under `~/.oleafly/`. `get_config` never sends the token to the
  webview. Only Settings connection info exposes it while the server is
  running.
- **Localhost only**: bind address is `127.0.0.1`. Requests with a browser `Origin` header are rejected, and `Host` must be loopback.
- **No arbitrary paths**: native tools accept only project-relative paths inside the project last reported by the app. Calls cannot supply another project ID, and the backend never guesses from other library projects.

### Why claude.ai in the browser cannot connect

A cloud chat service cannot reach `127.0.0.1` on your machine. Use **Claude Desktop** (or Claude Code, Cursor, etc.) instead. Do not tunnel the MCP port to the public internet: that would let anyone with the URL edit and delete your local project files.

## Troubleshooting

| Symptom | What to try |
|---|---|
| Empty tool list right after launch | The app registers tools a moment after startup. Retry `tools/list`. |
| Port changed from `5323` | The preferred port was unavailable, so Oleafly selected a free one. Copy the live URL from Settings. |
| HTTP 401 | Token mismatch (e.g. after Regenerate). Copy the new token into the client. |
| HTTP 403 | Client sent an `Origin` header or a non-loopback `Host`. Use a native MCP client, not a browser tab. |
| Call timed out | Each tool call waits up to **5 minutes** (300 s) for compiles or for you to click Approve. Approve or reject pending cards, or retry. A compile can take longer, up to an hour for a Quarto or Calepin notebook. It keeps running in Oleafly after the call times out, and tools that need the Oleafly window wait behind it, so let it finish before you retry. |
| Tool requires an active window | The tool mutates state or needs UI context. Open an Oleafly window and retry. Only bounded read-only file tools remain available without the renderer. |
| Cannot connect | The Oleafly application process must be running with MCP enabled. The server does not run after the application quits. |

## Non-goals (for now)

MCP resources, prompts, SSE push notifications, per-tool enable toggles, multi-window routing, tunnel support, and a bundled stdio binary are not in this release.
