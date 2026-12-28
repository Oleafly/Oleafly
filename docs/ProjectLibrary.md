# Project library

The library is the project lifecycle surface. It stores ordinary project
folders and metadata while providing discovery, templates, previews, and
recent-work navigation.

<div align="center">
  <img src="assets/readme/start-work.png" alt="Oleafly start screen offering a research project, project import, or template" width="100%" />
</div>
<p align="center"><em>Start with the kind of work you actually have: a new project, an existing project, or a template.</em></p>

## Implemented surface

- Project cards with engine, document kind, modification, bookmark, and preview
  state.
- Search with GitHub's issue search syntax: qualifiers, exclusions, AND, OR
  and parentheses (see below).
- An Advanced filters panel that reads and writes the same search text.
- Workspaces and folders that group projects, with folders inside folders (see
  below).
- Create, duplicate, rename, and delete project operations through the
  filesystem sandbox.
- Main-document and engine metadata persisted with each project.
- Compile and export history associated with the project.
- Template gallery integration and optional template-pack downloads.
- PDF and source import entry points.

<div align="center">
  <img src="assets/readme/project-library.png" alt="Oleafly project library with research projects organized as cards" width="100%" />
</div>
<p align="center"><em>Keep manuscripts discoverable without moving the project folders that contain them.</em></p>

The library also keeps import paths close to project creation. Existing
project archives, Word documents, Markdown, HTML, Typst, arXiv sources, and
GitHub repositories can start a new project without changing the original.

<div align="center">
  <img src="assets/readme/import-project.png" alt="Oleafly import project dialog for archives, documents, arXiv sources, and GitHub repositories" width="100%" />
</div>
<p align="center"><em>Bring the work you already have into a new project while leaving the original alone.</em></p>

## Workspaces and folders

A workspace holds folders and projects, and a folder holds projects and more
folders. The switcher beside the Oleafly name shows the workspace you are in.
Cmd+1 to Cmd+9 (Ctrl on Windows and Linux) switch between them. Everything
starts in Default Workspace, and the switcher's menu can rename it.

To make a folder, use the New folder button in the toolbar, or drag one project
onto another and hold it there for a moment. Both projects go into the
new folder, which is ready for you to name.

Drag a project or a folder onto a folder, a step of the path at the top, or the
workspace switcher to move it. If you hold it over a folder, the folder opens,
so you can drop it further inside. To move several, select them first. Without
the mouse, select a project, press M and type where it should go. Cmd+Z or
Ctrl+Z takes back the last change.

A folder's tile shows the five projects you used last. Click one of them to
open it, or click the front to open the folder. The right-click menu has New
project inside, New folder inside, Rename, Folder color, Move to, Export folder
as zip and Remove folder. Removing a folder keeps everything in it and moves
it up one level. When you delete several items at once, only the projects you
selected are deleted, never the ones inside a selected folder.

Search covers every workspace, and each result says which folder it is in.

The command palette (Cmd+K or Ctrl+K) does all of this from the keyboard while
you are on the home screen: new folder, new workspace, go to a workspace or
folder, move, rename, color, export, remove and undo. Folders show up in its
results by name, and a second Cmd+K on one lists what you can do with it. F2
renames the folder that has the focus, or the open one. Inside a project these
commands are not offered.

### Leaving a project

Click the Oleafly name in a project's toolbar to go home. If you opened the
project from a folder, Notes, a tool or another project, pointing at the name
shows two buttons instead. The arrow goes back to where you came from, and the
house goes to the top of the workspace. On a touch screen the two buttons are
always there. Each window remembers its own way back.

Settings > Appearance > Folders sets the shape of the front (Curved or Flat),
how the projects inside are drawn (Stacked or Bookshelf), and whether their
names always show or only while you point at the folder.

### Move a workspace to another computer

**Export workspace as zip**, in the workspace switcher, saves every project of
the workspace in one zip, inside the same folders you see on the home screen.
**Export folder as zip**, in a folder's menu, does that for one folder. To bring
it back, choose **Import > Project or workspace (.zip)** and leave ticked what
you want. A workspace comes back as a new workspace, and a folder goes into the
folder you have open. Names, colors and nesting are the same as before.

The zip works between Windows, macOS and Linux. If a file has a name the other
computer can't use, such as `fig:1.pdf` or `aux.tex` on Windows, or two names
that differ only in capitals, the import gives it a close name and tells you how
many files that was. Build output, Git history and symbolic links stay out of
the zip, as in the zip of a single project.

Your PDF annotations go along in both of these zips, comments included, so
think of that before you send one to somebody else. The zip of a single project
leaves them out.

You can also unzip it without Oleafly. It holds ordinary folders, and
`oleafly-workspace.json` lists the names, colors and nesting.

### Where the arrangement is kept

Folders and workspaces are not folders on your disk. Moving a project between
them changes one small file, `library-layout.json` in Oleafly's data folder,
and never moves, renames or opens the project's own files. That keeps Git, sync,
open windows, shared projects and links from notes working while you tidy up.

- A project the file doesn't mention is at the top of the first workspace. So
  after an update from a version without folders, every project is where it was.
- An older version of Oleafly ignores the file and shows every project in one
  list. Go back to the newer version and the folders are there again.
- Oleafly writes the file in one step and keeps the last good copy as
  `library-layout.backup.json`. If the file can't be read, Oleafly puts it
  aside, uses the copy and tells you. A file from a newer version is shown but
  not changed.
- Two windows can change folders at the same time. The second save is applied on
  top of the first.

### Folders and cloud sync

With cloud sync on, the arrangement goes to your other computers. When two
computers change it at the same time, both changes are kept, and if both moved
the same project, the computer that syncs last decides. The first time a
computer connects, its folders join the ones already in the cloud.

Backups carry the arrangement too. A project you restore goes back to the
folder it was in, and that folder is made again if it is gone.

## Searching the library

The search box on the home screen uses the same syntax as GitHub's issue and
pull request search. Words match the project name, ID, main file, folder
path, exports, engine, kind and cover colour. Qualifiers narrow the list:

| Qualifier | Example | Matches |
| --- | --- | --- |
| `is:` | `is:bookmarked`, `is:folder`, `is:library`, `is:forked` | Project state |
| `has:` and `no:` | `has:preview`, `no:exports` | Whether something exists |
| `engine:` | `engine:typst`, `engine:latex` | LaTeX, Typst or Markdown |
| `kind:` | `kind:image` | Document, image or diagram |
| `color:` | `color:mint` | Cover colour |
| `created:`, `updated:`, `opened:` | `created:>2026-01-01`, `updated:>@today-1w` | Dates |
| `in:` | `draft in:name` | Limits words to name, ID, file, path or export |
| `sort:` | `sort:name-asc`, `sort:created` | Order (`-desc` when left out) |

The rules match GitHub's:

- A space means AND. `AND` and `OR` (upper case) and parentheses group terms,
  up to five levels deep, and AND binds tighter than OR.
- Commas list alternatives: `engine:typst,markdown` matches either engine.
  Repeating a qualifier means both, so `engine:typst engine:markdown` matches
  nothing.
- A leading `-` excludes: `-engine:markdown`, `-is:bookmarked`. `NOT` works
  too, before a word or a qualifier, and `-word` excludes a word.
- Dates take `>`, `>=`, `<`, `<=`, ranges such as `2026-01-01..2026-03-31`
  with `*` for an open end, and `@today`, `@today-7d`, `@today-2w`,
  `@today-1m` or `@today-1y`.
- Quotes keep spaces together: `"lab notes"`, `in:path "My Papers"`.

An unknown qualifier is searched as plain text, as on GitHub, and gets a
warning. A value a qualifier doesn't accept is tinted amber and ignored. The
dropdown under the box offers qualifiers, values, AND, OR and Exclude as you
type, and the Advanced filters panel is a shortcut that edits the same text.
A query the panel can't show as a single choice appears there as Custom.

### Adding a qualifier

The parser, evaluator and suggestion logic live in `@oleafly/search-query`,
which knows nothing about projects. `src/components/library/project-search.tsx`
describes the project qualifiers as tables. A later feature, such as sharing
or sync, adds to those tables through a `ProjectSearchExtension`: an `is:` or
`has:` flag (`is:shared`, `has:conflicts`), a field (`owner:`), a text scope
or a sort order. Flags get `no:` for free. Each entry carries its label and
icon for the dropdown, so the new qualifier shows up there without UI work.

## Engineering boundaries

- Project source remains a normal directory and can be opened outside Oleafly.
- The library does not use a proprietary document database.
- Metadata is separate from source files and is not required for command-line
  compilation.
- Project IDs and filesystem paths are validated in Rust before mutation.
- No code that changes folders or workspaces touches a project's directory. A
  failure is written to the app log, and a save that fails is undone on screen.

## Engineering anchors

- `src/components/library/`: library and project creation UI.
- `packages/search-query/`: query parser, evaluator, suggestions and edits.
- `src/components/library/project-search.tsx`: the project qualifiers.
- `src/components/ui/query-search.tsx`: the search box and its dropdown.
- `src/store/files.ts` and `src/lib/queries/projects.ts`: client state.
- `src-tauri/src/project.rs`: lifecycle, metadata, and import/export commands.
- `src-tauri/src/paths.rs` and `src-tauri/src/sandbox.rs`: path policy.
- `src/lib/library-layout.ts`: every change to folders and workspaces, as pure
  functions.
- `src/store/library-layout.ts`: the open place, saving, undo and other windows.
- `src/components/library/library-drag.ts`: drag and drop.
- `src/contributions/library-commands.tsx`: the palette's commands and folders.
- `src/store/project-trail.ts`: the way back from a project, one per window.
- `src-tauri/src/library_layout.rs`: reading, writing, repair and backup of the
  file. `library_layout/merge.rs` joins two arrangements.
- `src-tauri/src/library_archive.rs`: the workspace zip, both ways.
- `src-tauri/src/project_zip.rs`: reading and writing the files of a project in a
  zip, and the names each system can use. Every zip import and export uses it.
- `src-tauri/src/cloud/layout.rs`: syncing the arrangement. It is kept at
  `/projects/library/version.json` in the cloud, a path that every storage
  provider already reports changes for and that older versions skip, because
  `library` is not a project ID.
