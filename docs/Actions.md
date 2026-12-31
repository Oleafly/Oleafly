# Actions

An action runs your own commands from inside Oleafly: a program such as
`makeglossaries` or `latexdiff`, a script, one of Oleafly's commands, a
snippet, or several of these in a row. If you used user commands in TeXstudio
or Texmaker, actions do the same job, and Oleafly can import the ones you have.

Actions sit next to snippets in Settings > Automation.

## Run an action

- Press `F9`, or click the actions button beside Recompile. Type to search,
  press Enter to run. The right arrow opens your snippets, and `F2` edits the
  selected action.
- Press Command-K or Ctrl-K and type part of the name or of the command.
- Press the action's own shortcut.
- Type `/` and the action's word in the editor, for example `/count`.
- Right-click in the editor and open Actions.
- Pin an action to show its icon on the editor toolbar.

`Shift-F9` runs the last one again. While an action runs, the button beside
Recompile spins, and running it a second time offers to stop it.

## The command palette

The palette holds everything actions can do, so your hands can stay on the
keyboard.

| Type | To |
| --- | --- |
| part of a name or command | find actions, snippets and files next to every other command |
| `/actions` | list your actions |
| `/snippets` | list your snippets, with a preview |
| `/log` | see what ran, with its output |
| `/files` | open a file of the project |
| `> texcount main.tex` | run a command once, or save it as an action |

Press Command-K or Ctrl-K again on a row for more: edit, pin, copy the
commands, show the last output, run it again.

## What ran

The output pane shares its place with the terminal. It lists each run of this
session with its steps, the exact command, what the program printed, the time
it took and the exit code. A message such as `intro.tex:12:3` opens that file
at line 12.

A notification says when an action has finished or failed, with the last line it
printed if it failed, and its Show output link opens this pane. From there you
can copy the output or send it to the assistant.

## Make an action

Open Settings > Automation > Actions and choose New action. Steps run from top
to bottom, and the run stops at the first error.

| Step | What it does |
| --- | --- |
| Program | Starts a program with its arguments |
| Script | Runs Python, Bash, PowerShell, JavaScript or R that is saved with the action |
| Oleafly command | Recompiles, saves, shows the PDF and so on |
| Snippet | Inserts a snippet with its fields |
| Another action | Runs the steps of that action here, with the questions it asks |
| Ask the assistant | Prefills the assistant composer with a prompt (you send it yourself) |

Each program and script step has these options:

- **Reads** gives it nothing, the selected text or the open file as input.
- **Output** goes to the output pane, a small window, a file, the clipboard,
  the cursor, or takes the place of the selection. If you edit the selected
  text while the program runs, Oleafly shows the result instead of writing
  over your edit.
- **Where it runs** is the project folder, the folder of the open file, or the
  build folder.
- **Go on if it fails** is for checkers that report problems with an exit code.
- **Only if this file changed** skips the step when a file is the same as last
  time.
- **Different on another system** holds other commands for Windows, macOS and
  Linux.

### Values

Type `$` in a command to insert a value. It shows as a chip.

| Written as | Stands for |
| --- | --- |
| `${MAIN_FILE}`, `${MAIN_NAME}` | the main file, with and without its extension |
| `${OPEN_FILE}`, `${OPEN_NAME}` | the open file, with and without its extension |
| `${PDF_FILE}` | the compiled PDF (see below) |
| `${BUILD_FOLDER}` | the folder with the `.aux`, `.log` and `.idx` files |
| `${BUILD_NAME}` | the name those files share, without an extension |
| `${SELECTION}`, `${WORD}` | the selected text, the word at the cursor |
| `${LINE}`, `${COLUMN}` | where the cursor is |
| `${CURRENT_DATE}` | today's date, such as `2026-12-25` |
| `${PROJECT_FOLDER}`, `${PROJECT_NAME}` | the project |
| `${FILES:chapters/*.tex}` | every file that matches, each as its own argument |

On Windows, Adobe Acrobat locks a PDF while it shows it, and Oleafly can't
compile again until you close it. Use the Oleafly command **Open the PDF in
another app**, which opens a copy, or a viewer that doesn't lock files, such as
SumatraPDF.

Paths are written from the folder the step runs in, so `${MAIN_FILE}` is right
in the build folder too.

An action can ask before it runs:

| Written as | Asks for |
| --- | --- |
| `${1:draft}` | text, starting as `draft` |
| `${1\|draft,final\|}` | one of the options |
| `${1@file}`, `${1@image}` | a file or an image of the project |
| `${1@label}`, `${1@cite}` | a label or a citation key |

Use `${1}` again to repeat the first answer.

Press Enter to run with the values shown. Where you search for a file, a label or
a citation key, Enter picks one and Command-Enter or Ctrl-Enter runs.

### Steps as text

Turn on **Show as text** to write all steps in one box, one per line.

```text
@recompile
if ${BUILD_FOLDER}/${BUILD_NAME}.glo: in build: makeglossaries ${BUILD_NAME}
@recompile
-chktex -q ${OPEN_FILE}
latexindent - < selection > selection
SumatraPDF -reuse-instance ${PDF_FILE} &
```

| Sign | Means |
| --- | --- |
| `@recompile`, `@snippet name`, `@run name` | an Oleafly command, a snippet, another action |
| `if file:` first | only if that file changed |
| `in build:` or `in file:` | run in the build folder, or beside the open file |
| `-` first | go on after an error |
| `< selection`, `< file` | what the program reads |
| `> popup`, `> selection`, `> cursor`, `> clipboard`, `> terminal`, `> notes.txt` | where its output goes |
| `&` last | don't wait for the program to close |

Programs start without a shell, so pipes and `$( )` need a script step. When
you paste a command that uses them, the editor offers to turn it into one.
Scripts read the same values from their environment, such as
`OLEAFLY_MAIN_FILE`. A Python script doesn't look for modules in the project
folder. To use one from there, add the folder yourself:
`sys.path.append(os.environ["OLEAFLY_PROJECT_FOLDER"])`.

## Run an action by itself

An action can run before you compile, after you compile, when you save, or
when a project opens. Only compiles and saves you start yourself count.
Automatic compiles and autosave don't, so an action can't set itself off
again. These runs stay quiet unless they fail, and Oleafly stops one after ten
minutes.

## Import from another editor

Choose Import from another editor in Settings > Automation > Actions, then pick
a file or drop one in. Oleafly reads `texstudio.ini`, `texmaker.ini`,
`.txsMacro` files, Oleafly action files and VS Code `settings.json`, and shows
each command beside what it becomes. When you pick a VS Code `settings.json`,
Oleafly reads only the `latex-workshop.latex.*` entries and ignores the rest of
the file.

- Commands become actions. `%`, `@`, `?am.tex` and `txs:///compile` turn into
  the matching values and steps.
- Tags and macros become snippets, with their fields, triggers and shortcuts.
  They wrap the selected text as they did before. Texmaker's tags get
  Shift+F1 to Shift+F10. A shortcut that Oleafly uses itself, such as Shift+F9,
  is left out, and the import says so.
- Shortcuts come along when no other action and nothing in Oleafly uses them.
- Options you added to pdfLaTeX, XeLaTeX, LuaLaTeX or latexmk go to
  [Compiler options](CompilationEngines.md#compiler-options), next to the ones
  you have there. Oleafly leaves out what it already does, and the import names
  the options it can't take, such as `--shell-escape`.
- Scripts written for TeXstudio's own editor can't be converted.

You can paste a TeXstudio command straight into a step too. The editor offers
to convert it.

## Share actions with a project

In the action editor, set Group to **Shared with this project**. The action
goes into `oleafly-actions.json` in the project folder, so coauthors get it
with the files. Shared actions can't take shortcuts, run by themselves or
change anyone's toolbar, and they can only run other actions of the same
project.

## Safety

Actions can do anything you can do on your computer, so Oleafly is careful with
those you didn't write yourself.

- A restricted folder runs no programs. Trust the folder first.
- An action from a project, an import or an edited file shows its exact
  commands, where their output goes and any prompt for the assistant before the
  first run. If any of that changes later, it asks again. Oleafly compares the
  commands, not the files they use. If you agreed to `python plots.py`, a later
  change to `plots.py` runs without a question, as it would in a terminal.
- Oleafly splits a command into arguments before it fills in the values. A file
  called `x; rm -rf ~.tex` is one argument and can't add a command, and a file
  called `--option.tex` arrives as `./--option.tex`.
- When a value picks the program or lands inside code, as in
  `sh -c "wc ${OPEN_FILE}"`, or when an assistant prompt includes a document
  value such as `${SELECTION}` or `${OPEN_FILE}`, Oleafly asks before every
  run. Assistant steps only fill in the composer and never send on their own.
- Set Ask before running to Every time if you want to see each run first, or
  turn on Confirm every time for one action.
- What you agreed to stays on this computer. It isn't part of a settings export.

## Where actions are kept

Your actions are JSON files in the `actions` folder of Oleafly's data folder,
beside `snippets`. You can edit them by hand or keep them in version control.
Oleafly reads them again when you come back to the window. If a file has a
mistake, Settings shows what is wrong, the actions that worked keep working, and
Oleafly doesn't write over the file.

```json
{
  "version": 1,
  "actions": [
    {
      "id": "word-count",
      "name": "Word count",
      "languages": ["latex"],
      "keys": "Alt-Shift-w",
      "slash": "count",
      "steps": [
        { "app": "save-all" },
        { "run": "texcount -inc -total ${MAIN_FILE}", "output": "popup" }
      ]
    }
  ]
}
```
