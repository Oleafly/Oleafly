# General application surface

General features are the application shell around the editor and document
engines. They provide project lifecycle, navigation, preferences, and local
state without changing the source format.

## Implemented areas

- Project library with engine, document kind, modification, bookmark, and
  preview metadata.
- Workspaces and nested folders that group projects on the home screen without
  moving their files.
- Create LaTeX, Typst, and Markdown projects from editable templates.
- Nested source tree with create, rename, duplicate, delete, and main-document
  selection operations.
- Autosave with dirty-state and compile-result freshness tracking.
- Command palette and omnibar for project and document actions.
- System, light, and dark appearance using shared design tokens.
- Settings for engines, language servers, AI providers, MCP, shortcuts, and
  downloads.
- Terminal dock with split panes and shells you can rename and color per
  project.
- Local word count, project search, logs, and diagnostic surfaces.
- Update checks through the signed application updater.

<div align="center">
  <img src="assets/readme/command-palette.png" alt="Oleafly search box finding projects, documents, commands, and tools" width="100%" />
</div>
<p align="center"><em>Search the workspace and open commands or tools from one place.</em></p>

## Search

The search box (Command-Shift-F, or Ctrl-Shift-F on Windows and Linux) and
the Search panel in a project read the same query language: words, quoted
phrases, AND, OR, NOT or `-`, parentheses, and the filters `path:`, `ext:`
and, in the search box, `project:`. The button at the right end of the field
picks how words match. Best match ranks files with more matches first. Exact
text and Regular expression use ripgrep's matcher, and Fuzzy matches file
paths the way fzf does. Every mode follows `.gitignore` and skips build files
such as `.aux`, `.log` and `.pdf`. With Notes on, `/notes` searches notes and
the blocks inside them.

## Appearance

Appearance has three choices: System, Light, and Dark. System follows the
operating system and changes when it does, with no restart needed. You can set
it from the theme menu in the toolbar or the home dock, the App tab under
Appearance in settings, the welcome screen, or the command palette.

Scrollbars show while you scroll and while you point at them, then fade. To keep
them in view, turn on **Always show scrollbars** in Settings > Appearance > App.

## Terminal dock

The terminal dock holds up to ten shells per project. With one terminal, a
slim header shows its name, the restricted-folder badge when it applies, and
the actions: Split side by side, Split stacked, New terminal, Close terminal
and Terminal settings. With two or more terminals and room to spare, a list on
the right takes over, one row per terminal with its own close button. A split
shows two to four terminals at once, side by side or stacked, grouped under one
heading in the list. In a narrow dock the name turns into a menu for switching
terminals.

Double click a name or a row, or press F2 on a row, to rename it. Right click
it for the same rename, a color from the project cover palette, and the close
actions: this one, the others, the ones above, the ones below. The color shows
as a dot before the title. Titles and colors are saved per project, so a
terminal slot reopens with the name and color it had. Shift+F10 or the context
menu key opens the menu when a row has focus.

File paths and web addresses in terminal output are links. Hover one to see
where it points, and click it to open it. While a program reads the mouse, as
vim and tmux do, hold ⌘ (Ctrl on Windows and Linux) as you click. A source file
opens in the editor at the line and column the output gives, PDFs and images
open in their viewer tab, and web addresses open in your browser. Paths inside
the project get a link, absolute or relative. Paths outside it stay plain text.

Right click the output for Add to chat, Copy, Paste, Select all, Find in
terminal, Clear and Scroll to bottom. Add to chat puts the selected lines in
the assistant's composer as a chip. A very long selection keeps its last 20,000
characters. If a shell stops right after it starts, its pane stays open with
the error and offers Restart and Close.

Settings > Appearance > Terminal picks the shell new terminals start. On
Windows the choices are PowerShell 7, Windows PowerShell, Command Prompt, Git
Bash, WSL and a custom path, and the default is PowerShell 7 when it is
installed. On macOS and Linux the default is your login shell, and a custom
path works there too. Terminals that are already open keep their shell. The
same section sets the scrollback, copy on select, what Shift+Enter sends and,
on macOS, whether Option works as Meta.

Shift+Enter starts a new line in command-line agents instead of sending what
you typed; the Shift+Enter setting turns it back into Enter. To copy and paste,
use Ctrl+Shift+C and Ctrl+Shift+V on Windows and Linux. On Windows, Ctrl+C
also copies when text is selected (without a selection it stops the running
program) and Ctrl+V pastes. On macOS, ⌘C and ⌘V work as everywhere else.
Ctrl+Shift+F (⌘F on macOS) searches the output, and ⌘K clears it on macOS. While a
terminal has focus, keys go to the shell; [Terminal keys](KeyboardShortcuts.md#terminal-keys)
lists the app shortcuts that still work there.

Terminals you are not looking at keep running and keep all of their output.
When a program rings the bell in one of them, its row gets a dot, and so does
the terminal button while the dock is closed. Hover a terminal's name to see
the title its program set.

Right click a folder in the file tree, or the empty space below the files, and
choose Open in terminal to start a terminal in that folder. Drag files or
folders onto a terminal to type their paths, quoted for the shell. They can come
from the file tree or from Finder, File Explorer or your file manager. An agent
running in the terminal, such as Claude Code, can then open what you dropped.

Closing a terminal that is still running a program asks first, and so do
closing or switching the project and quitting Oleafly while one runs. Don't ask
again in that question, or the setting in Settings > Appearance > Terminal,
turns it off.

Terminals have the `oleafly` command on their PATH once Oleafly has set it up,
and `OLEAFLY_CLI` holds its full path.

<div align="center">
  <img src="assets/readme/project-terminal.png" alt="Oleafly terminal opened beside a manuscript project" width="100%" />
</div>
<p align="center"><em>Run project commands in a terminal tab without leaving the editor and PDF workspace.</em></p>

## Local-first policy

Project files, optional Git history, compiled artifacts, indexing, preview
rendering, spellchecking, and preflight remain local unless the user selects a
network operation. The app has no mandatory account or telemetry requirement.
Downloading a spelling dictionary is the one spell-check operation that leaves
the machine. It fetches two files from a public package CDN, so the CDN learns
which language you picked and nothing else: no document text, no project name,
no account. Offline mode refuses the download.

## Engineering anchors

- `src/store/`: application state domains.
- `src/components/library/`: project library and template selection.
- `src/components/settings/`: settings surfaces.
- `src/components/dock/`: terminal dock, its list and its splits.
- `src/contributions/`: palette, rail, and command registration.
- `src-tauri/src/paths.rs` and `src-tauri/src/sandbox.rs`: path policy.
