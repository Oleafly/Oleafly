# Keyboard shortcuts

Shortcuts are application contributions backed by a small typed store. The
default bindings are platform-aware: `Mod` means Command on macOS and Ctrl on
Windows and Linux.

## Default bindings

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Recompile | Command-Enter | Ctrl-Enter |
| Command palette | Command-K | Ctrl-K |
| Search all documents | Command-Shift-F | Ctrl-Shift-F |
| Go to PDF (SyncTeX) | Command-Shift-J | Ctrl-Shift-J |
| Shortcut reference | Command-/ | Ctrl-/ |
| Toggle terminal | Ctrl-` | Ctrl-` |
| New terminal | Ctrl-Shift-` | Ctrl-Shift-` |
| Close terminal | Ctrl-Shift-W | Ctrl-Shift-W |
| Next terminal | Ctrl-PageDown | Ctrl-PageDown |
| Previous terminal | Ctrl-PageUp | Ctrl-PageUp |
| Toggle sidebar | Command-B | Ctrl-B |
| Toggle PDF preview | Command-Option-P | Ctrl-Alt-P |
| Toggle Zen mode | Ctrl-Command-Shift-F | Shift-F11 |
| Open folder | Command-Shift-O | Ctrl-Shift-O |
| Open settings | Command-, | Ctrl-, |
| Zoom in | Command-= | Ctrl-= |
| Zoom out | Command-- | Ctrl-- |
| Reset zoom | Command-0 | Ctrl-0 |
| Copy path | Command-Option-C | Shift-Alt-C (Windows), Ctrl-Alt-C (Linux) |
| Copy relative path | Command-Shift-Option-C | Ctrl-Shift-Alt-C |
| Show in file manager | Command-Option-R | Shift-Alt-R (Windows), Ctrl-Alt-R (Linux) |
| Close LaTeX environment | Command-Option-. | Ctrl-Alt-. |
| Surround with environment | Command-Option-E | Ctrl-Alt-E |

New terminal works anywhere in a project. Close terminal, Next terminal and
Previous terminal act while focus is in the terminal dock, including inside a
terminal. The backtick in Toggle terminal and New terminal is the key left of 1
on every keyboard layout, so on a UK, German, French or Spanish layout press
that key even though it types another character.

Zen mode hides the toolbar, sidebar, assistant and terminal so only the editor
(and the PDF, if it was showing) is left. While it is on, the toggle shortcuts
for the sidebar and terminal, the command palette and search still
work, and Toggle PDF preview shows or hides the PDF, including one a compile
opened. Press Escape twice within half a second, or use the same shortcut, to
leave. Command-B and Ctrl-B still mean Bold while the editor has focus, so the
sidebar toggle only works from outside the editor. Settings > Appearance >
Project has the Zen mode options.

Copy path, Copy relative path and Show in file manager use the same default
keys as VS Code. In the Explorer they act on the file row that has focus, and
anywhere else on the file in the front editor tab. If the editor already uses
one of these keys, the editor wins, so Command-Option-C still makes a code
block in a Markdown file. The right-click menus on Explorer rows and editor
tabs show each action's current key. VS Code
also has two-step chords that start with Command-K or Ctrl-K. Oleafly has none,
since that key opens the command palette, so Copy relative path on Windows is
Ctrl-Shift-Alt-C instead.

The reference list is generated from `SHORTCUT_DEFINITIONS` in
`src/store/shortcuts.ts`; it is the source of truth for labels and defaults.

## Editor keys

These live in the editor's own keymap rather than the shortcut store, so they
are not remappable. They apply in LaTeX sources. The keys in the next two
sections are the exception.

| Key | Effect |
| --- | --- |
| Enter on an `\item` line | Starts the next item at the same level |
| Enter at the end of a `\begin{...}` line | Writes the matching `\end` below |
| Shift-Enter | Plain newline, no item marker |
| Backspace behind an `\item` marker | Blanks the marker, then deletes it |
| Backspace inside an empty math pair | Removes both delimiters |

The completion popup binds Enter ahead of these keys. When it has a suggestion
ready, it takes the key; otherwise Enter falls through to the editor keys
below.

## Keybinding modes

Settings > Appearance > Editor picks the keybinding set the source editor
uses: Default, Vim or Emacs. Vim keeps its status line and its `:w` save.
Emacs binds `C-s` and `C-r` to the search panel, pushing the mark first so
`C-x C-x` comes back, `C-x C-s` to save, `C-a` and `C-e` to the start and end
of the visual line, and `C-k` to kill to the visual line end. A mode sees a
key before every other editor binding, so while Vim or Emacs is on it wins
any chord it claims.

## Remappable editor keys

Settings > Keyboard Shortcuts > Editor keys records a new chord for any of
these. Backspace leaves an action unbound, Escape cancels, and every row has
its own reset.
The reset control at the foot of the section restores the application
shortcuts and these together.

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Uppercase | Ctrl-U | Ctrl-U |
| Lowercase | Ctrl-Shift-U | Ctrl-Shift-U |
| Title case | unbound | unbound |
| Delete line | Command-D | Ctrl-D |
| Duplicate selection or line | Command-Shift-D | Ctrl-Shift-D |
| Add cursor above | Ctrl-Option-Up | Ctrl-Alt-Up |
| Add cursor below | Ctrl-Option-Down | Ctrl-Alt-Down |
| Go to line | Command-Shift-L | Ctrl-Shift-L |
| Toggle comment | Command-/ | Ctrl-/ |
| Select next occurrence | unbound | unbound |
| Indent | unbound | unbound |
| Outdent | unbound | unbound |

Two defaults shadow a CodeMirror one. Delete line takes `Mod-D` from select
next occurrence, which is why that action ships unbound; bind it elsewhere if
you want it. Uppercase takes `Ctrl-U` from undo selection on Windows and
Linux. `Shift-Mod-K` still deletes a line and `Mod-Alt-Up` and `Mod-Alt-Down`
still add cursors whatever you remap.

`Mod-/` is also the default for the shortcut reference. Inside the editor the
comment toggle wins and the reference stays shut; anywhere else the reference
opens.

## Terminal keys

While a terminal has focus, keys go to the shell. These app shortcuts still
work from the terminal: Toggle terminal, Command palette, Open settings and the
four terminal tab shortcuts, with whatever bindings you gave them. On macOS
every other Command shortcut keeps working too, except Command-F, Command-K,
Command-Left, Command-Right and Command-Backspace, which the terminal uses, so
Command-K clears the terminal there instead of opening the command palette. On
Windows and Linux, Ctrl with a letter, Alt combinations, function keys and keys
such as Enter, Tab and the arrows go to the shell. That includes the shortcuts
above when they are bound to Ctrl with a letter, or to Ctrl with a key such as
PageUp, PageDown or an arrow. With the default bindings, Ctrl-K, Ctrl-PageUp
and Ctrl-PageDown reach the shell, so bind the command palette and the
next and previous terminal shortcuts to other keys to use them from the
terminal. Chords a shell has no use for, such as Ctrl-= and Ctrl-0, still
reach Oleafly. Ctrl-Shift-F finds in the
terminal output there instead of searching all documents, and plain Ctrl-F
stays with the program, for vim, less and the shell's line editor. Characters
typed with an input method or AltGr always reach the shell.

The terminal turns these keys into what shells and command-line programs
expect:

| Key | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Shift-Enter | ESC CR (as Option-Enter) | LF in Git Bash and under WSL, Enter in Command Prompt, ESC CR in PowerShell and other shells | ESC CR in zsh and fish, LF in other shells |
| Option-Left, Option-Right | Word left, word right | | |
| Alt-Left, Alt-Right | | Word left, word right (as Ctrl-Left, Ctrl-Right) | Word left, word right (as Ctrl-Left, Ctrl-Right) |
| Alt-Up, Alt-Down (Option on macOS) | Sent as Ctrl-Up, Ctrl-Down | Sent as Ctrl-Up, Ctrl-Down | Sent as Ctrl-Up, Ctrl-Down |
| Command-Left, Command-Right | Start, end of line | | |
| Command-Backspace | Delete to line start | | |
| Command-K | Clear the terminal | | |
| Ctrl-Backspace | | | Delete word before |
| Ctrl-Delete | | Delete word after | Delete word after |
| Ctrl-/ | Undo (0x1F) | Undo (0x1F) | Undo (0x1F) |
| Ctrl-Shift-C, Ctrl-Shift-V | | Copy, paste | Copy, paste |
| Ctrl-C with text selected, Ctrl-V | | Copy, paste | |
| Command-F | Find | | |
| Ctrl-Shift-F | | Find | Find |

Shift-Enter sends a plain Enter instead when Settings > Appearance > Terminal
says so.

## Notes

These shortcuts exist only while Notes is switched on in Settings >
Experimentation. They work in the Notes window. Settings > Keyboard Shortcuts
lists them in a Notes tab and can rebind them. See [Notes](Notes.md).

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Notes: go to note | Command-O | Ctrl-O |
| Notes: today's note | Command-Shift-D | Ctrl-Shift-D |
| Notes: graph | Command-Shift-G | Ctrl-Shift-G |
| Notes: local graph | Command-Option-G | Ctrl-Shift-M |
| Notes: outline | Command-Option-O | Ctrl-Shift-K |
| Notes: ask agent | Command-J | Ctrl-J |
| Notes: new note | Command-Option-N | Ctrl-Shift-N |
| Notes: search notes | Command-Option-F | Ctrl-Shift-A |
| Notes: bookmark note | Command-Option-B | Ctrl-Shift-Y |
| Notes: copy link to note | Command-Option-L | Ctrl-Shift-X |
| Notes: note info | Command-Option-I | Ctrl-Shift-T |
| Notes: quick capture (works in every app) | Command-Shift-Option-Space | Ctrl-Shift-Alt-Space |
| Notes: copy link to block | Command-Shift-L | Ctrl-Shift-L |
| Notes: back | Command-[ | Alt-Left |
| Notes: forward | Command-] | Alt-Right |

On Windows and Linux, local graph, outline, new note, search, bookmark, copy
link and note info use Ctrl-Shift where macOS uses Command-Option, not
Ctrl-Alt. Windows treats Ctrl-Alt as AltGr, which types characters like ł or {
on many European layouts. Some Linux desktops also take Ctrl-Alt keys for
themselves: Ctrl-Alt-L locks the screen on KDE, XFCE, Cinnamon and MATE.

Bookmark, copy link and note info act on the note you are working in. Note info
opens or closes the Info panel, or folds the properties under the title when
note info is inline. Search notes shows the sidebar first if it is hidden.

Back and forward move through what the tab you are in has shown. A mouse's back
and forward buttons do the same.

Ask agent acts while focus is in a note. With text selected it quotes the
selection in the note's assistant. Otherwise it opens the assistant, or folds
it when its box is empty. Copy link to block also acts while focus is in a
note, on the paragraph, list item or table the cursor is in.

The note editor has its own keys, which cannot be remapped. The Notes tab in
Settings > Keyboard Shortcuts lists them too:

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Bold | Command-B | Ctrl-B |
| Italic | Command-I | Ctrl-I |
| Underline | Command-U | Ctrl-U |
| Strikethrough | Command-Shift-S | Ctrl-Shift-S |
| Inline code | Command-E | Ctrl-E |
| Highlight in the last color used | Command-Shift-H | Ctrl-Shift-H |
| Superscript | Command-. | Ctrl-. |
| Subscript | Command-Shift-, | Ctrl-Shift-, |
| Heading 1 to 6 | Command-Option-1 to 6 | Ctrl-Alt-1 to 6 |
| Turn into text | Command-Option-0 | Ctrl-Alt-0 |
| Quote | Command-Shift-B | Ctrl-Shift-B |
| Code block | Command-Option-C | Ctrl-Alt-C |
| Bullet list | Command-Shift-8 | Ctrl-Shift-8 |
| Numbered list | Command-Shift-7 | Ctrl-Shift-7 |
| Task list | Command-Shift-9 | Ctrl-Shift-9 |
| Check or uncheck a task | Command-Enter | Ctrl-Enter |
| Accept the current suggested change | Command-Enter | Ctrl-Enter |
| Bring back a change you just rejected | Command-Z | Ctrl-Z |
| Find and replace in the note | Command-F | Ctrl-F |
| Select the whole note | Command-A | Ctrl-A |
| Line break in the same paragraph | Shift-Enter | Shift-Enter |
| Insert menu, at the start of a line | / | / |
| Link to a note | [[ | [[ |
| Add a tag | # | # |

While a suggested change is waiting, Command-Enter or Ctrl-Enter accepts it.
Otherwise it checks or unchecks the task under the cursor.

Tab and Shift-Tab indent and outdent a list item, and Tab in a code block
inserts spaces. Enter on a selected formula or footnote marker opens its
source.

On the graph, the arrow keys move between notes, Enter opens one, plus and
minus zoom in and out, and 0 fits the whole graph. In Go to note, Enter opens
the note and Command-Enter or Ctrl-Enter opens it in a new tab.

F6 or Ctrl-Tab moves focus to the next panel of the Notes window, and adding
Shift goes back. On a focused tab, Left, Right, Home and End move between tabs,
and Delete or Backspace closes it.

## Configuration model

- Users can change bindings from the shortcut settings surface.
- Bindings are validated before being stored in local application state.
- Reset one binding or restore all defaults.
- Modifier-only keys and invalid platform combinations are rejected.
- On Windows and Linux, Shift-Alt with a letter can be recorded without Ctrl,
  the way VS Code binds Copy path on Windows. macOS leaves Shift-Option with a
  letter to typing accented characters.
- Reserved operating-system and browser commands are reported rather than
  silently shadowed.

## Engineering anchors

- `src/store/shortcuts.ts`: definitions, matching, persistence, and labels.
- `src/store/editor-keymap.ts`: editor key definitions, parsing, and
  persistence.
- `packages/editor/src/editor-commands.ts` and `emacs-mode.ts`: the editor
  commands behind the remappable keys and the Emacs customisations.
- `src/store/shortcuts.test.ts`: platform, persistence, and reservation tests.
- `src/contributions/commands.tsx`: command registration and execution.
