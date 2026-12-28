# Keyboard shortcuts

Shortcuts are application contributions backed by a small typed store. The
default bindings are platform-aware: `Mod` means Command on macOS and Ctrl on
Windows and Linux. The defaults follow VS Code wherever Oleafly has the same
feature.

Every place that names a key reads it from the same bindings: tooltips, menus,
the command palette, the shortcut reference (Command-/ or Ctrl-/) and Settings >
Keyboard Shortcuts. Rebind an action and all of them show the new key. On macOS
keys show as symbols (⇧⌘J). On Windows and Linux they use the key names printed
on keyboards for the interface language, so German shows Strg+Umschalt+J.
Buttons and menu items also give their keys to screen readers through
`aria-keyshortcuts`.

## Profiles

The Profile menu beside the tabs in Settings > Keyboard Shortcuts picks the set
of keys. Oleafly, TeXstudio and Texmaker are built in, and the same menu saves,
imports and exports people's own. Change keyboard profile in the command palette
switches too.

A profile is a built-in one plus the keys that differ from it. Changing a key
changes the profile in use, and each profile keeps its changes while another is
in use. A built-in profile with changes says Edited, and Undo my changes, the
reset beside a row or Reset to defaults puts back the keys it came with. Save as
new profile moves the changes into a profile of their own and leaves the
built-in one as it was. Deleting a profile goes back to the one it was based on.

The profile is about keys only. Vim and Emacs modes work beside any of them.

### TeXstudio and Texmaker

The keys come from the editors' source code: `uiconfig.xml`, `texstudio.cpp`
and `qeditor.cpp` of TeXstudio 4.9.10, and `texmaker.cpp` of Texmaker 5.0.2,
which the Texmaker 6 manual still matches. Both call Ctrl what is Command on a
Mac. An action neither editor has a key for keeps Oleafly's.

| Action | TeXstudio | Texmaker |
| --- | --- | --- |
| Recompile (Build & View, Quick Build) | F5 | F1 |
| Compile without showing the PDF (Compile, PDFLaTeX) | F6 | F6 |
| Go to PDF (View, View PDF) | F7 | F7 |
| Next, previous tab | Ctrl-PageDown, Ctrl-PageUp | Alt-PageDown, Alt-PageUp |
| Zen mode (Full Screen, not on macOS) | F11 | Ctrl-Shift-F11 |
| Inline math | Ctrl-Shift-M | Ctrl-Shift-M |
| Display math | Alt-Shift-M | Alt-Shift-M |
| Numbered equation | Ctrl-Shift-N | Ctrl-Shift-N |
| Subscript, superscript | Ctrl-Shift-D, Ctrl-Shift-U | Ctrl-Shift-D, Ctrl-Shift-U |
| `\frac`, `\dfrac` | Alt-Shift-F, Ctrl-Shift-F | Alt-Shift-F, Ctrl-Shift-F |
| `\sqrt`, `\left`, `\right` | Ctrl-Shift-Q, L, R | Ctrl-Shift-Q, L, R |
| Emphasis, typewriter | Ctrl-Shift-E, T | Ctrl-Shift-E, T |
| Small caps, sans serif | Ctrl-Shift-C, A | Ctrl-Shift-C, A |
| Slanted | | Ctrl-Shift-S |
| `\item`, `\\` | Ctrl-Shift-I, Ctrl-Enter | Ctrl-Shift-I, Ctrl-Enter |
| Surround with, close an environment | Ctrl-E, Alt-Enter | |
| Comment | Ctrl-T toggles | Ctrl-T |
| Uncomment | Ctrl-U | Ctrl-U |
| Indent, outdent | | Ctrl->, Ctrl-< |
| Go to line | Ctrl-G (Command-L on macOS) | Ctrl-G |
| Replace | Ctrl-R | Ctrl-R |
| Find next | F3 | Ctrl-M (not on macOS), F3 |
| Next, previous problem | Ctrl-Shift-Down, Ctrl-Shift-Up (not on macOS) | Alt-Down, Alt-Up |
| Delete line | Ctrl-K | |
| Delete to the end of the line | Alt-K (not on macOS) | |
| Select line | Ctrl-L (not on macOS) | |

Some of these keys had another job, and some can't work everywhere:

- Command palette moves to Ctrl-Shift-P in the TeXstudio profile, Ask AI to edit
  selection to Ctrl-J, and New window to Ctrl-Alt-Shift-N in both.
- Duplicate selection or line has no key in either, because Ctrl-Shift-D writes a
  subscript. Shift-Alt-Down still copies the line (Ctrl-Shift-Alt-Down on Linux).
- Focus next part and Focus previous part move from F6 to Ctrl-Alt-Right and
  Ctrl-Alt-Left, TeXstudio's Focus Viewer and Focus Editor. Linux uses Ctrl-F6
  and Ctrl-Shift-F6, because GNOME and XFCE switch workspaces with those arrows.
- Next and previous bookmark have no key in either, because F7 goes to the PDF.
  Raise and lower section level have none, because those arrows move the focus.
  Ctrl-F7 still adds or removes a bookmark.
- Texmaker's Ctrl-M is the key that lets Tab move focus out of the editor, which
  becomes Alt-M. Escape and then Tab still leaves the editor.
- On macOS, Option with a letter types a character, so display math and `\frac`
  add Command (Shift-Option-Command-M and F). `\sqrt` is Ctrl-Shift-Q there,
  since Command-Shift-Q logs out.
- On Linux, GTK takes Ctrl-Shift-U to type a character by its code, and typing
  one replaces the selection, so superscript is Ctrl-Alt-U there.
- Bibliography, index and glossary runs have no key, because Oleafly runs them
  when the document needs them. TeXstudio's two-step keys (Ctrl-Shift-P and then
  a letter) have no counterpart.
- The user tags and macros of both editors aren't part of a profile. Import them
  in Settings > Automation, and they keep the shortcuts that are free. See
  [Actions](Actions.md).

### Your own profiles

Export writes a small JSON file with only the keys that differ from the built-in
profile. It says `Mod` for Command or Ctrl, so a file from Windows works on a
Mac. Import reads it back and switches to it. Entries for actions this version
doesn't have are left out, and a message says how many. The settings file and
cloud sync carry the profile in use and the saved ones too.

From VS Code, under Import in the menu, lets you choose a `keybindings.json`
file and shows what Oleafly can use before making a profile. You can also choose
a `keybindings.json` directly through From a file. It knows VS Code's own
commands and those of LaTeX Workshop. As in VS Code, a later rule wins, an
imported key is taken from the action that had it, and a `-command` rule leaves
the action without a key. Two-step keys and commands Oleafly doesn't have are
listed with the reason. `when` conditions are ignored. Oleafly only reads the
file you choose.

### Keys that clash

Recording a key that another action uses says which one, and Use it here moves
the key and leaves the other action without one. That goes for the keys of your
own actions and snippets too. Enter does the same, and Escape keeps things as
they were. A few keys can't be taken: the ones the system
reserves, Undo and Redo, and for an application shortcut the fixed editor keys.

An older setup or a file edited by hand can still bring two actions on one key.
Settings then lists each pair at the top of the page with a button for the
action that should keep it. Two actions that never act in the same place, such
as a terminal shortcut and an editor key, can share a key.

## Default bindings

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Recompile | Command-Enter | Ctrl-Enter |
| Compile without showing the PDF | unbound | unbound |
| Command palette | Command-K | Ctrl-K |
| Search all documents | Command-Shift-F | Ctrl-Shift-F |
| Go to PDF (SyncTeX) | Command-Shift-J | Ctrl-Shift-J |
| Shortcut reference | Command-/ | Ctrl-/ |
| Toggle terminal | Ctrl-` | Ctrl-` |
| New terminal | Ctrl-Shift-` | Ctrl-Shift-` |
| Close terminal | Ctrl-Shift-W | Ctrl-Shift-W |
| Next terminal | Ctrl-PageDown | Ctrl-PageDown |
| Previous terminal | Ctrl-PageUp | Ctrl-PageUp |
| Split terminal side by side | Command-D | Ctrl-Shift-D |
| Split terminal stacked | Command-Shift-D | Ctrl-Shift-Alt-D |
| Toggle sidebar | Command-B | Ctrl-B |
| Toggle editor | Command-Option-K | Ctrl-Alt-K |
| Toggle PDF preview | Command-Option-V | Ctrl-Alt-V |
| Toggle AI assistant | Command-Option-B | Ctrl-Alt-B |
| Toggle Zen mode | Ctrl-Command-Shift-F | Shift-F11 |
| Open folder | Command-Shift-O | Ctrl-Shift-O |
| New window | Command-Shift-N | Ctrl-Shift-N |
| Open settings | Command-, | Ctrl-, |
| Zoom in | Command-= | Ctrl-= |
| Zoom out | Command-- | Ctrl-- |
| Reset zoom | Command-0 | Ctrl-0 |
| Copy path | Command-Option-C | Shift-Alt-C (Windows), Ctrl-Alt-C (Linux) |
| Copy relative path | Command-Shift-Option-C | Ctrl-Shift-Alt-C |
| Show in file manager | Command-Option-R | Shift-Alt-R (Windows), Ctrl-Alt-R (Linux) |
| Next tab, Previous tab | unbound | unbound |
| Actions menu | F9 | F9 |
| Run the last action again | Shift-F9 | Shift-F9 |
| Focus next part | F6 | F6 |
| Focus previous part | Shift-F6 | Shift-F6 |

New terminal works anywhere in a project. Close terminal, Next terminal,
Previous terminal and the two split shortcuts work while focus is in the
terminal dock, including inside a terminal. Holding Close terminal down closes
one terminal, not several. The split keys only split inside the dock. In the
editor, Command-D still selects the next match and Command-Shift-D or
Ctrl-Shift-D duplicates the line. In Notes, Command-Shift-D or Ctrl-Shift-D
opens today's note. Since these never act in the same place, Settings lets a
terminal dock shortcut share a key with an editor key or a Notes shortcut. A
split holds up to four terminals. Past that, the split shortcuts do nothing
and a screen reader says why. The backtick in Toggle terminal and New terminal
is the key left of 1 on every keyboard layout, so on a UK, German, French or
Spanish layout press that key even though it types another character.

Zen mode hides the top bar, sidebar, assistant and terminal, leaving the editor
and the PDF if it was showing. The editor keeps its formatting toolbar and
status line. The PDF keeps its toolbar, now with a Recompile button. While Zen
is on, the sidebar and terminal toggle shortcuts, the command palette and search
still work, and Toggle PDF preview shows or hides the PDF, including one a
compile opened. Press Escape or the same shortcut to leave. An Escape that
closes a menu, list or dialog, or clears a selection, does only that. Command-B and Ctrl-B still mean Bold while the editor has focus, so the
sidebar toggle only works from outside the editor. Settings > Appearance >
Project has the Zen mode options.

Focus next part and Focus previous part move the keyboard focus around the
window: sidebar, editor, PDF, assistant and terminal, skipping the ones that are
hidden. They work from inside the terminal too.

Toggle diff has no key until you set one in Settings > Keyboard Shortcuts. It
shows the Diff of the agent tab in front, and pressing it again goes back to
that tab's chat. Show diff in the command palette opens the Diff too. In the
Diff, J and K go to the next and previous change. Past a file's last change, J goes on
to the next file that isn't folded, and K does the same going back. With
per-change Revert on, R reverts or reapplies the change at the cursor.

In the PDF's Annotations list, J and K go to the next and previous annotation
and N to the next open one. Enter shows the one in focus on the PDF and in the
source, A applies or revises it, R rejects an AI finding, E or C edits it,
Backspace or Delete deletes it, and U takes back the last decision.
Shift-Command-Enter or Shift-Ctrl-Enter sends the ticked annotations to the
assistant. In the annotation card, Command-Enter or Ctrl-Enter saves, and
Shift-Command-Enter or Shift-Ctrl-Enter saves and makes the edit.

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

## Home screen

These keys work on the home screen while no text field, menu or dialog has the
focus. They can't be remapped.

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Go to workspace 1 to 9 | Command-1 to Command-9 | Ctrl-1 to Ctrl-9 |
| Move the selected items, or the one with focus | M | M |
| Rename the folder with focus, or the open one | F2 | F2 |
| Take back the last change to folders and workspaces | Command-Z | Ctrl-Z |
| Clear the selection, then leave the search, then go up one folder | Escape | Escape |

Escape does one of these at a time. The command palette has the same actions and
the rest of what folders and workspaces can do. See
[Project library](ProjectLibrary.md).

## Snippet and action shortcuts

A snippet or an action can have a shortcut of its own, set in Settings >
Automation. The shortcut reference lists them. A snippet's shortcut works while
the cursor is in the document and can replace a fixed key of the editor. See
[Snippets](Editor.md#snippets) and [Actions](Actions.md).

## Editor keys

These live in the editor's own keymap rather than the shortcut store, so they
are not remappable. `src/lib/built-in-keys.ts` lists them, and the keys Oleafly
adds to the editor are bound from that list, so the shortcut reference and
Settings always match what the editor does. The reference hides a key when an
application shortcut or an editor key you recorded uses it, since that one
wins.

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Move line up, down | Option-Up, Option-Down | Alt-Up, Alt-Down |
| Copy line up, down | Shift-Option-Up, Shift-Option-Down | Shift-Alt-Up, Shift-Alt-Down (Ctrl-Shift-Alt on Linux) |
| Select all occurrences of the selection | Command-Shift-L | Ctrl-Shift-L |
| Change all occurrences | Command-F2 | Ctrl-F2 |
| Expand the selection | Ctrl-Shift-Command-Right | Shift-Alt-Right |
| Find next, previous | Command-G, Command-Shift-G, F3, Shift-F3 | F3, Shift-F3 |
| Find the selected text | Command-E | |
| Find the next, previous match of the selection | Command-F3, Shift-Command-F3 | Ctrl-F3, Shift-Ctrl-F3 |
| Find and replace with the replace field open | Command-Option-F | Ctrl-H |
| Go to matching bracket | Shift-Command-\ | Shift-Ctrl-\ |
| Toggle block comment | | Shift-Alt-A (Ctrl-Shift-A on Linux) |
| Fold, unfold | Command-Option-[, Command-Option-] | Ctrl-Shift-[, Ctrl-Shift-] |
| Fold all, unfold all | Ctrl-Option-[, Ctrl-Option-] | Ctrl-Alt-[, Ctrl-Alt-] |
| Undo, redo the last cursor change | Command-U, Command-Shift-U | Ctrl-U, Alt-U |
| Move to the previous, next word part | Ctrl-Option-Left, Ctrl-Option-Right | |
| Toggle word wrap | | Alt-Z |
| Go to next, previous problem | F8, Shift-F8 | F8, Shift-F8 |
| Let Tab move focus out of the editor | Ctrl-Shift-M | Ctrl-M |
| Suggest completions | Ctrl-Space, Option-Escape | Ctrl-Space |
| Save the file | Command-S | Ctrl-S |
| Close the tab (not while a dialog is open, in a terminal, or in Vim or Emacs mode with Ctrl) | Command-W | Ctrl-W |
| Add a cursor | Option-click | Alt-click |
| Column selection | Shift-Option-drag | Shift-Alt-drag |

Command-click and Ctrl-click go to a definition, as in VS Code, which is why
adding a cursor uses Option or Alt. On macOS the editor never takes Option with
a letter, because on most keyboard layouts that types a character (ą on a
Polish keyboard, @ on a German one), so block comment has no key there.

The find bar takes VS Code's keys while it has focus: Option-Command-C,
Option-Command-W and Option-Command-R on macOS, or Alt-C, Alt-W, Alt-R and
Alt-P elsewhere, switch match case, whole word, regular expression and preserve
case. Option-Enter or Alt-Enter selects every match, Shift-Command-1 or
Ctrl-Shift-1 replaces one, and Command-Option-Enter or Ctrl-Alt-Enter replaces
all. Command-Enter or Ctrl-Enter in the replace field replaces all too.

LaTeX sources add these:

| Key | Effect |
| --- | --- |
| Command-Option-. or Ctrl-Alt-. | Closes the open environment (you can add a key of your own) |
| Command-Option-E or Ctrl-Alt-E | Surrounds the selection with an environment (same) |
| Enter on an `\item` line | Starts the next item at the same level |
| Enter at the end of a `\begin{...}` line | Writes the matching `\end` below |
| Tab in math | Jumps past the closing bracket, then out of the math |
| Tab, Enter and Shift-Enter in a matrix | Next cell, new row and leave, with Fast math on |
| Shift-Alt-F on Windows and Linux | Formats the file |
| Shift-Enter | Plain newline, no item marker |
| Backspace behind an `\item` marker | Blanks the marker, then deletes it |
| Backspace inside an empty math pair | Removes both delimiters |

The completion popup binds Enter ahead of these keys. When it has a suggestion
ready, it takes the key; otherwise Enter falls through to the editor keys
above. Typst and Markdown files have their own list keys and formatting keys;
the shortcut reference shows the ones for the file in front.

## Keybinding modes

Settings > Appearance > Editor picks the keybinding set the source editor
uses: Default, Vim or Emacs. Vim keeps its status line and its `:w` save.
Emacs binds `C-s` and `C-r` to the search panel, pushing the mark first so
`C-x C-x` comes back, `C-x C-s` to save, `C-a` and `C-e` to the start and end
of the visual line, and `C-k` to kill to the visual line end. A mode sees a
key before every other editor binding, so while Vim or Emacs is on it wins
any chord it claims. On Windows and Linux `C-k` is also the command palette's
shortcut, so in Emacs mode Ctrl-K opens the palette only while the source
editor doesn't have the focus. Settings > Keyboard Shortcuts can give the
palette another key.

## Remappable editor keys

Settings > Keyboard Shortcuts > Editor records a new chord for any of
these. Backspace leaves an action unbound, Escape cancels, and every row has
its own reset.
The reset control at the foot of the section restores the application
shortcuts and these together. The keys below are the Oleafly profile's.

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Uppercase | Ctrl-U | unbound |
| Lowercase | Ctrl-Shift-U | unbound |
| Title case | unbound | unbound |
| Delete line | Command-Shift-K | Ctrl-Shift-K |
| Duplicate selection or line | Command-Shift-D | Ctrl-Shift-D |
| Add cursor above | Command-Option-Up | Ctrl-Alt-Up (Windows), Shift-Alt-Up (Linux) |
| Add cursor below | Command-Option-Down | Ctrl-Alt-Down (Windows), Shift-Alt-Down (Linux) |
| Go to line | Ctrl-G | Ctrl-G |
| Toggle comment | Command-/ | Ctrl-/ |
| Select next occurrence | Command-D | Ctrl-D |
| Indent | unbound | unbound |
| Outdent | unbound | unbound |
| Move section up, down | unbound | unbound |
| Raise, lower section level | unbound | Ctrl-Alt-Left, Ctrl-Alt-Right (Windows) |
| Find and replace in the project | Command-Shift-H | Ctrl-Shift-H |
| Add or remove a bookmark | Command-F7 | Ctrl-F7 |
| Next, previous bookmark | F7, Shift-F7 | F7, Shift-F7 |
| Highlight, strikethrough | unbound | unbound |
| Insert page break | unbound | unbound |
| Switch the equation number on or off | unbound | unbound |
| Comment out lines, Uncomment lines | unbound | unbound |
| Delete to the end of the line | unbound | unbound |

These also have fixed keys, listed under Editor keys. A key you record works
beside the fixed one: find next and previous, find and replace with the replace
field open, go to next and previous problem, select line, ask AI to edit the
selection, let Tab move focus out of the editor, surround with an environment
and close the environment.

The rest write markup, and none has a key in the Oleafly profile: emphasis,
underline, slanted, typewriter, small caps, sans serif, inline and display math,
numbered equation, subscript, superscript, fraction, display-style fraction,
square root, left and right delimiter, list item and line break. Each wraps the
selection, or leaves the cursor where the text goes. They write LaTeX, Typst or
Markdown to suit the file, and a format without a spelling for one, such as
slanted text in Typst, leaves the key alone. In a fraction, Tab goes on to the
denominator.

These are VS Code's keys. Uppercase and lowercase have no VS Code default; they
keep Ctrl-U and Ctrl-Shift-U on macOS only, because on Windows and Linux Ctrl-U
undoes the last cursor change. On Windows and Linux, Ctrl-G goes to a line, so
find next stays on F3 there. CodeMirror's own `Shift-Mod-K` still deletes a
line and `Mod-Alt-Up` and `Mod-Alt-Down` still add cursors whatever you remap.

`Mod-/` is also the default for the shortcut reference. Inside the editor the
comment toggle wins and the reference stays shut; anywhere else the reference
opens.

## Terminal keys

While a terminal has focus, keys go to the shell. These app shortcuts still
work from the terminal: Toggle terminal, Command palette, Open settings and the
six terminal shortcuts (new, close, next, previous and the two splits), with
whatever bindings you gave them. On macOS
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

Settings won't let Close terminal, Next terminal, Previous terminal or the two
split shortcuts use a key the terminal needs. On every system that rules out
Shift-F10, Ctrl-/ and Alt with an arrow key (Option on macOS). On macOS it also
rules out Command-F, Command-K, Command-Left, Command-Right and
Command-Backspace, and on Windows and Linux Ctrl-Shift-F, Ctrl-Shift-C,
Ctrl-Shift-V and Ctrl-Delete, plus Ctrl-Backspace on Linux. The other shortcuts
that work from the terminal can still take these keys, and then they win over
the terminal, except Command-K and Shift-F10, which the terminal always keeps.

## Model picker

While the model picker is open, Command-1 to Command-9 (Ctrl-1 to Ctrl-9 on
Windows and Linux) pick the row showing that number. Only the first nine rows
you can pick have one. Command-Shift-Up and Command-Shift-Down (Ctrl-Shift on
Windows and Linux) move to the previous or next tab in the rail, from Favorites
through each provider and each agent that can run on this computer, and clear
the search. Up and Down move through the list, Left in an empty search moves
into the rail, and Right comes back. Escape clears a typed search first and
closes the picker on the next press. None of these keys do anything while the
picker is closed, so they never clash with another shortcut.

## Assistant message box

These keys act only while the message box has focus, in the assistant, the CLI
agent panel or a note's assistant. Outside the box they keep their usual
meaning.

| Key | In the message box |
| --- | --- |
| Enter | Sends the message, or queues it while the assistant is still working |
| Shift-Enter | Starts a new line |
| Up in an empty box | Brings back the last message you sent. Up and Down then step through the earlier ones |
| Escape | Closes the menu that /, $ or @ opened |
| Page Up, Page Down | Scroll the conversation once the box can't scroll any further itself |
| Open model picker | Opens the model picker. It has no key until you set one in Settings > Keyboard Shortcuts |
| Control-T | Steps the reasoning effort to its next level. Change the key in Settings > Keyboard Shortcuts |
| Start dictation | Starts dictating into the message box. It has no key until you set one in Settings > Keyboard Shortcuts |
| Escape while dictating | Cancels the recording |
| Enter while dictating | Stops and inserts the text, or also sends it if Settings > AI Assistant > Dictation says so |

The assistant adds no default key anywhere else, and it leaves alone the keys
that already mean something: Command-Enter or Ctrl-Enter (recompile, and accept a
suggested change in a note), Command-Shift-L or Ctrl-Shift-L (select every
occurrence in the editor, copy a link to a block in Notes), Command-Shift-G or
Ctrl-Shift-G (the Notes graph, and find previous on macOS), and Ctrl-Shift-M,
Ctrl-Shift-A and Ctrl-Shift-X on Windows and Linux, which Notes uses for the
local graph, search and copying a link to a note. If you give Open model picker
a key, Settings checks it against every other shortcut the same way it does for
the rest.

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
| Notes: outline | Command-Option-O | Ctrl-Shift-Q |
| Notes: ask agent | Command-J | Ctrl-J |
| Notes: new note | Command-Option-N | Ctrl-N |
| Notes: search notes | Command-Option-F | Ctrl-Shift-A |
| Notes: bookmark note | Command-Shift-Y | Ctrl-Shift-Y |
| Notes: copy link to note | Command-Option-L | Ctrl-Shift-X |
| Notes: note info | Command-Option-I | Ctrl-Shift-T |
| Notes: quick capture (works in every app) | Command-Shift-Option-Space | Ctrl-Shift-Alt-Space |
| Notes: copy link to block | Command-Shift-L | Ctrl-Shift-L |
| Notes: back | Command-[ | Alt-Left |
| Notes: forward | Command-] | Alt-Right |

On Windows and Linux, local graph, outline, search, copy link and note info
use Ctrl-Shift where macOS uses Command-Option, not Ctrl-Alt. New
note is Ctrl-N there, because Ctrl-Shift-N opens a new window. Windows treats
Ctrl-Alt as AltGr, which types characters like ł or { on many European
layouts. Some Linux desktops also take Ctrl-Alt keys for themselves:
Ctrl-Alt-L locks the screen on KDE, XFCE, Cinnamon and MATE.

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

## Keyboard and screen reader use

- F6 and Shift-F6 move between the parts of the window. Each part is a named
  region, so a screen reader announces where the focus landed.
- In the editor, Tab indents. To leave the editor with the keyboard, press
  Escape and then Tab, or turn on Tab focus mode with Ctrl-M (Ctrl-Shift-M on
  macOS) so Tab moves the focus until you turn it off. A screen reader
  announces the mode, and the editor's description says how to leave.
- F8 and Shift-F8 move to the next or previous problem, and a screen reader
  reads its message.
- Shift-F10, or the Menu key on keyboards that have one, opens the right-click
  menu of whatever has focus: a file, a tab, a project card, the editor at the
  text cursor, or the terminal at its cursor. The terminal's menu has Add to
  chat, Copy, Paste, Select all, Find in terminal, Clear and Scroll to bottom.
- A screen reader hears how each compile ended. Automatic compiles only speak
  up when the result changes, so typing doesn't bring a stream of
  announcements.
- The editor's accessible name includes the open file's name.
- When you record a shortcut in Settings, Escape cancels and Tab leaves the
  recorder. The new key, a reset or a clash with another action is announced.
- Tooltips open on keyboard focus as well as on hover, stay open while the
  pointer is over them, and close with Escape.
- Focus shows as a fill or a border colour, never an outline, and Windows
  High Contrast and the operating system's increased contrast setting are
  respected.

## Configuration model

- Users can change bindings from the shortcut settings surface, and pick, save,
  import and export whole profiles.
- No two default bindings clash, across application shortcuts, editor keys and
  Notes shortcuts. A test checks it for every platform.
- Bindings are validated before being stored in local application state.
- Reset one binding or all of them to the keys of the profile in use.
- An application shortcut left without a key is stored as `cleared`. An empty
  key without that mark is an old default, so it takes the current one.
- Modifier-only keys and invalid platform combinations are rejected.
- On Windows and Linux, Shift-Alt with a letter can be recorded without Ctrl,
  the way VS Code binds Copy path on Windows. macOS leaves Shift-Option with a
  letter to typing accented characters.
- Reserved operating-system and browser commands are reported rather than
  silently shadowed.

## Engineering anchors

- `src/store/shortcuts.ts`: definitions, matching, persistence, and labels.
- `src/lib/keyboard.ts`: one parser and formatter for every key shown in the
  app, with localized key names and the `aria-keyshortcuts` form.
- `src/lib/built-in-keys.ts`: the fixed editor, PDF and Notes keys.
- `src/components/editor/cm/vscode-keymap.ts` and `editor-a11y.ts`: the VS Code
  editor keys Oleafly adds and the keyboard accessibility keys.
- `src/store/editor-keymap.ts`: editor key definitions, parsing, and
  persistence.
- `src/lib/keymap-presets.ts`: the TeXstudio and Texmaker keys. A test checks
  every preset on every platform for clashes and keys that can't work.
- `src/store/keymap-profiles.ts`: the profile in use and the saved ones. The two
  key stores hold the keys in use, and this store writes down what changed when
  another profile takes over. Switching updates each store once.
- `src/lib/keymap-conflicts.ts`: which actions can meet, and who uses a key.
- `src/lib/vscode-keybindings.ts`, `src/lib/keymap-file.ts` and
  `src-tauri/src/vscode_keybindings.rs`: import and export.
- `src/components/editor/cm/editor-key-commands.ts`: what the editor actions
  write in each format.
- `src/components/settings/shortcuts/`: the profile menu, the key rows and the
  import dialog.
- `packages/editor/src/editor-commands.ts` and `emacs-mode.ts`: the editor
  commands behind the remappable keys and the Emacs customisations.
- `src/store/shortcuts.test.ts`: platform, persistence, and reservation tests.
- `src/contributions/commands.tsx`: command registration and execution.
