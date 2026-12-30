# PDF preview

The preview surface is a PDF.js-backed reader embedded beside the source. It
can also open in a detached preview window. The preview is driven by the
compiled artifact and retains the last accepted PDF while a newer compile is
pending or has failed.

<div align="center">
  <img src="assets/readme/pdf-preview.png" alt="Oleafly PDF preview beside the source editor" width="100%" />
</div>
<p align="center"><em>Keep the source and the latest accepted PDF visible together.</em></p>

## Implemented controls

- Continuous scroll with virtualized page rendering.
- Single-page and two-page spread layouts.
- Previous page, next page, and direct page-number navigation.
- Zoom in, zoom out, fit to width, and fit to height.
- Fullscreen preview mode.
- Present the PDF as slides, from the start or from the current page. An
  optional presenter view shows the next slide, a timer, and speaker notes.
- Rotate clockwise by 90 degrees.
- Dark mode draws each page in dark colors: the theme's panel and panel text
  colors in the dark theme, and a dark gray page with light gray text in the
  light theme. The toolbar, search highlights and the space around the pages
  keep the app's own colors. Pick other colors under the PDF dark mode switch in
  Settings > Appearance > PDF Preview, or set the `pdf-dark-page` and
  `pdf-dark-text` tokens in Theme customization or a theme file; each light
  and dark theme keeps its own pair. A page color lighter than the text
  color gives a tinted light page, such as sepia, instead of an inverted
  one.
- Dark mode can be Off, On or Match app theme. Match app theme turns pages
  dark while the app is dark. In light mode they look as printed, or keep the
  light tint the light theme's page colors give, such as sepia. The invert
  button in the toolbar sets the choice to On or Off. All windows share it, so
  a change in the preview window shows in the main window too.
- In dark mode, pictures and included figures keep their colors: photos,
  screenshots, plots saved as images, and figures included from PDF or EPS
  files. Text, tables and anything drawn in the document itself, such as TikZ
  or an SVG image in Typst, follow the dark page, and so do small marks such
  as plot markers and slide bullets. A scanned page, a page pulled in from
  another PDF and a slide background go dark with the rest of the document,
  while the photos and figures on them keep their colors. A figure saved with
  wide empty margins keeps only what it draws. A light tint such as sepia
  tints pictures along with the page.
- Download the displayed PDF with a chosen filename.
- Document outline and in-document text search.
- Compile-log and preview tabs in the same surface.
- Password prompt for encrypted PDFs.
- Stale-preview indicator when the visible artifact is not current.
- A **Partial PDF** label when the PDF comes from a compile with errors. Click it
  to see them. See [Errors and partial PDFs](CompilationEngines.md#errors-and-partial-pdfs).

## Live pages

With **Live pages** on in Settings > Experimentation, the Recompile menu offers
**Live** beside Manual and Auto, in LaTeX projects on Tectonic and in Typst
projects. Live adds a **Live** tab beside PDF and Logs, whose pages change on
every edit, saved or not. The PDF tab stays as it was. How it works is in
[CompilationEngines.md](CompilationEngines.md#live-pages).

- A project opens on the tab chosen in Settings > Appearance > PDF, which is the
  PDF at first. Picking Live goes to the Live tab.
- Page number, zoom, fit, fullscreen, dark mode and the reading position work
  as they do for the PDF. Dark mode inverts pictures too.
- Text can be selected and copied, and search and the outline work. In LaTeX
  they need a pause in typing first, and a document with EPS figures has them
  only on the PDF tab.
- Click a page to open its source line. The forward jump from the editor
  scrolls to the line and marks it.
- Links in the document and web links work.
- A document that opens shows its steps, a page that isn't drawn yet shows a
  spinner, and a note says when the rest of a long document is still coming.
- The first error shows on the page and opens its line. The status bar counts
  the errors on the live pages while they are on screen. Warnings stay in the
  logs.
- Annotations, PDF review, two-page layout, rotation, presenting, downloading
  and the separate preview window need the PDF tab.
- While the Live tab is on screen, automatic compiles rest. They catch up when
  you go back to the PDF tab.

## Source navigation

When the active engine emits valid SyncTeX data, forward SyncTeX moves from the
editor to the corresponding PDF location and inverse SyncTeX moves from a PDF
click back to source. Engines that do not provide SyncTeX advertise that
capability as unavailable instead of showing a non-functional control.

For LaTeX, a click resolves to the smallest text line under the pointer. A
click in blank space takes the nearest line inside the smallest box around it,
so a click below the last paragraph of a chapter still opens that chapter. The
line number comes from the kern and glue records inside the text line, which
carry the source line each word was read from. A text line's own tag points at
the line that ended its paragraph, so it is only the fallback. Boxes whose input
has no file name, such as table of contents entries Tectonic reads from its
build folder, never become the target. Forward search uses the same records to
find the text line that holds the requested source line.

If you jump to the PDF while a compile is running, or a compile finishes before
the jump is ready, Oleafly waits up to 10 seconds for that compile and jumps on
the new PDF. The pane and the detached window behave the same. When nothing is
compiling, a jump on an out-of-date PDF still works.

**Scroll the editor and the PDF together** in the toolbar, or in Settings >
Appearance > PDF Preview, keeps both sides at the same place while you scroll
either one. It lines up the text a third of the way down the pane. It works for
LaTeX and Typst, and rests while a compile is running.

### Another PDF viewer

Settings > General > System > Other PDF viewer opens the compiled PDF in
SumatraPDF, Skim, Okular, Zathura, the default PDF app, or any command you type,
at the line you are editing. **Use it for Go to PDF** makes Go to PDF open that
viewer. Oleafly gives the viewer its own copy of the PDF with SyncTeX paths that any
viewer can read, in `viewer` in the build folder, and refreshes it after every
compile. To jump back, paste the command shown there into the viewer's settings for
inverse search. It calls `--goto`, described in
[os-integration.md](os-integration.md#arguments-and-second-launches).

Typst sync does not use SyncTeX data. It goes through the Tinymist language
server and needs Typst 0.13 or newer (Tinymist 0.13.30 or newer). With an older
Typst, the engine reports sync as unavailable, the same as Markdown, and the
controls stay hidden. Tinymist starts with the first click. That click waits
for it, with a short note on screen, then jumps. If no line turns up within 15
seconds, the note says so.

The first sync in a Typst project starts Tinymist's preview server, which takes
about a second. After that a click answers at once. The server stops after 10
minutes without a sync, and when Oleafly quits. If Oleafly crashes or is
force-quit, it stops that leftover server the next time it starts.

A click always points into the PDF on screen, which can be older than the
editor. In a shared project that happens all the time, because a co-author's
typing changes the text while you click. Oleafly finds the line in the text
that built the PDF and follows it through the edits since, so the cursor still
lands on the word you clicked. Show in PDF works the same way in reverse.

Selecting text in the PDF never jumps to the source, so copying text leaves the
editor where it is. A single click jumps.

## The toolbar

The preview toolbar is one row in three parts.

- On the left, **Logs** and **PDF** switch between the compile log and the
  document. The Logs tab carries the result of the last compile in a small
  badge with a soft tint: the time it took, green for a clean build and amber
  when there were warnings, or **Failed** in red. While the Logs tab is the
  open one the badge turns white on the tab's colour. In a narrow preview the Logs tab shows only
  its icon and the badge. The PDF tab keeps its name.
- In the middle are the tools, always in the same order: the outline, Find,
  **Annotate a region**, **Annotations** with its count in a small badge, the
  page number, dark mode, fullscreen, **Open the PDF in a new window**, reader
  view, rotate, the single and two-page layouts, **Present** and **Export**. Export holds Download, Save to project, Sync PDF
  on compiles and Copy output path. A tool that is on has a short colored bar
  under it.
- On the right is **PDF preview settings**. It stays there in the Logs view.

With enough room every tool is on the bar. When the preview gets narrower, the
page number first drops its total. After that the tools that no longer fit move
into a **More** menu at the end of the row, in this order: Present, the page
layout, rotate and reader view, then the window button, fullscreen and dark
mode, then **Annotations** and **Annotate a region**. Export, the outline, Find and the page number
stay longest.

## A PDF in the project folder

With **Sync PDF on compiles** on, Oleafly saves the PDF in the project folder
and writes it again after each successful compile of the main document. The file
is named after the project's title. It never replaces a file Oleafly didn't
write: if the name is taken, the copy becomes `Title_2.pdf`. Renaming the
project starts a new copy and leaves the old one. A Quarto document that builds
a single web page saves that page as an HTML file instead. Fast compiles don't
update the copy. In a project you share or edit live on Overleaf, the copy
stays on your computer.

Turn it on for one project with **Sync PDF on compiles** in the preview's
**Export** menu. To have it in every new project, turn on **Sync PDF on
compiles by default** in Settings > Appearance > PDF Preview. Projects you
create, start from a template, import, clone or join then start with it on. A
project keeps its own choice, so changing the default later doesn't undo it,
and the choice comes along when you export, duplicate or import the project.

It is off by default because the copy takes space: each checkpoint keeps the
PDF of its version, and cloud sync uploads it. With Git, the PDF shows up in
Source Control like any other file.

The default doesn't reach:

- Projects you already have. **Existing projects**, under the default, says how
  many have it on. **Turn on for all**, or **Turn off for all** while the
  default is off, changes the rest after you confirm. The order of your Library
  stays the same. A project whose folder was moved, deleted or is on a drive
  that isn't connected isn't counted or changed.
- A folder you open from your computer without copying it into the Library.
  Turn it on in the Export menu, or with **Turn on for all**.
- Figures and notes, which have no synced PDF.

## The PDF in its own window

**Open the PDF in a new window** in the preview toolbar, or in its More menu
when the toolbar is narrow, moves the PDF into a window of its own. In that
window the same button reads **Dock it back**, and its compile bar has a
**Dock it back** button too. Either one brings the PDF back. Closing the
window does the same. If you leave the PDF in its own window, it opens there
again the next time you open the project.

The PDF opens at the spot you read last, in the pane or in the window,
whatever the zoom. That's true when you detach it, dock it back, close the
window, open it again or reopen the project. Closing the PDF window hides it
with an empty page, and the next detach shows it again, so windows don't pile
up.

The window shows the same preview as the pane: the toolbar and More menu, the
compile log, the outline, Find, annotations, reviews, the stale pill and the
startup steps. Its compile bar has the same compile, engine and option
controls as the main window. Forward and inverse search work both ways between
the editor and the window.

A few jobs stay with the main window, and the PDF window hands them over:

- Compiling, saving files and the project's settings.
- A review's decisions, comments, feedback and Apply for a task. The window
  shows the review and sends each choice to the main window, which writes it.
- Review with AI, Send to assistant and Comment for coauthors.
- The editor, Settings, the command palette, the terminal and the rest of the
  main window.

When the assistant shows you a page of the PDF, the page opens in the PDF
window. The PDF stays in its own window, and the assistant's reply says where
it showed the page.

### Keys in the PDF window

Every key that works on the PDF in the pane also works in the window: the page
keys, PDF zoom, Find (Cmd+F, Enter and Escape), Recompile (Cmd+Enter) and Go
to PDF (Cmd+Shift+J). App keys pressed in the window go to the main window.
If the result shows up there, the main window comes to the front. That's the
case for the command palette (Cmd+K), Settings (Cmd+,), the terminal, the
sidebar, Zen mode and the shortcut reference. Recompile, Go to PDF, New window
and the keys that copy or reveal a file's path leave the windows where they
are. Interface zoom (Cmd+=, Cmd+- and Cmd+0) sets both windows to the same
level. On Windows and Linux, use Ctrl in place of Cmd.

Edit > Undo and Edit > Redo in the menu bar act on the text you're typing in
the PDF window, such as the comment of an annotation.

### Staying in front

On macOS the PDF window stays in front of its own project window while
Oleafly is the app you're using. **Keep above the main window** in the
window's toolbar turns this off (it's in the More menu when the toolbar is
narrow). While the main window shows the command
palette, Settings, a dialog or anything else that waits for an answer, the PDF
window moves behind it, so it never hides what just opened. It comes back to
the front when that closes, or when you click the PDF window.

### Zoom and reading position

Both windows share the zoom and the spot you're reading, per project. Leaving
the PDF in its own window, docking it back, reloading a window and reopening
the project all come back to the same page and the same place on that page.
The zoom is kept across restarts. A window starts recording its spot only
after it has scrolled back to the saved one. Close it while it's still opening
the PDF and the earlier spot stays.

### How the two windows work together

The main window owns the project and is the only one that writes files,
review decisions or annotations. The PDF window reads the compiled PDF itself
and sends everything else to the main window.

| Event | Sent by | What it carries |
|---|---|---|
| `preview:workspace` | Main window | What the shared preview shows: compile status, the log (new text only, after the first full copy), engine, options and offers |
| `preview:command` | PDF window | A user action, with an `id` when the window waits for an answer |
| `preview:reply` | Main window | The answer to a command that had an `id`, sent after any review update it caused |
| `pdf-review:session` | Main window | The open review and its view choices, plus its files and changes whenever those change |
| `preview:forward` | Main window | A forward search result. The window keeps it until it shows the PDF the result belongs to |
| `preview:reveal` | Main window | A page the assistant asked to show. The window answers whether it could |
| `preview:show` | Main window | Show the PDF or the compile log, as when a review opens or Zen mode opens the log |
| `pdf-annotations-changed` | Backend | A project's annotations changed, so every window reads them again |

Each message from the main window carries the protocol version `v`, an `epoch`
that changes every time the main window loads, and a `seq` that grows with
every message. The PDF window drops a message older than one it already has
and starts over when the epoch changes. Commands from the PDF window carry `v`
too. When the two versions differ, the PDF window reloads once to pick up the
main window's version. The main window won't run anything a window of another
version asks for. It answers that window's pending requests with a failure and
sends its own state, which shows the window the version and makes it reload.

The PDF window may call only the app commands it needs: reading the compiled
PDF or web page and a review's stored PDFs, reading and writing annotations,
saving a copy and showing it in its folder, the Typst version in use, PDF sync
and Keep above. The list is `PREVIEW` in `src-tauri/src/window_commands.rs`.
Everything else goes to the main window as a command.

## Annotations

Annotations are off by default. Turn them on in Settings > Appearance > PDF
Preview > PDF review. The same switch gives each change in the Diff tab its own
Revert and Reapply, as described in [AI Copilot](AICopilot.md#change-and-approval-model).

- Select text on the PDF and a row offers **Comment**, **Delete**, **Replace**,
  **Insert** and **Comment for coauthors**. The selection snaps to whole words.
  Each of the first four opens the annotation card on that kind, and the switch
  at the top of the card changes the kind without losing what you wrote.
  - **Comment** asks for a change in your own words. The suggestions under the
    text box (Rewrite, Shorten, Clarify, Add citation and Correct) say what you
    want in one click, so a suggestion alone is enough to save.
  - **Delete** asks for the passage to go. The card shows it struck through and
    takes an optional reason.
  - **Replace** starts with the passage already in the text box and shows the
    difference word by word while you edit it.
  - **Insert** asks for the text you write to go right after the selection.
- The top of the card quotes the passage and says where it is, for example
  "p. 3 → main.tex:42". The source location is looked up the moment the card
  opens, so saving doesn't wait for it.
- **Save** (Cmd+Enter or Ctrl+Enter) adds the annotation. For the kinds that
  change the text, **Save and apply** (Shift+Cmd+Enter or Shift+Ctrl+Enter)
  also makes the edit. A comment is only saved here, and Revise is on its card
  in the annotations panel. When the quote occurs once in the lines around the
  source location, Apply edits the file directly and Revert can take the edit
  back. Otherwise the inline AI edit opens in the editor with the instruction
  filled in, and the annotation is marked Addressed once you accept its change.
- **Discard**, Escape or a click outside closes the card without adding
  anything. If you had written something, a message offers **Restore**.
- For an equation, a figure or anything else you can't select as text, turn on
  **Annotate a region** in the toolbar and drag a box around it. The region
  keeps the text inside the box and the lines just above and below it.
- Each annotation is a tinted box on the page with a numbered pin in the margin
  beside its first line, so the pin never covers text. Your annotations are
  amber, findings from Review with AI are violet, and finished ones are green.
  Point at a pin to see who wrote it, when, its kind and its note, or the
  word-by-word difference for a replacement. Numbers are never reused, even
  after you delete one.
- The **Annotations** button counts the open annotations and opens the list.
  Its filter shows Open, Done or All. The list groups AI review, Your
  annotations, Needs placing and Done (folded), and under each group the
  annotations follow the source, with the file and section as subheadings.
  A section whose subsections have annotations gets its own subheading above
  them.
  Each card shows its number, its kind, the category of an AI finding, its
  state and its place ("p. 3 · main.tex:42"), which shows the passage on the
  PDF and in the source. Then come the passage or the difference, the note
  (click it to read all of it) and the actions: Apply or Revise, Revert after
  an applied edit, Accept and Reject for an AI finding, Edit and Delete.
  **Delete all** is under **More** and asks first. Both Delete and Delete all
  offer **Restore**, which brings the annotations back with their numbers.
- Keys in the list: J and K move to the next and previous annotation, N to the
  next open one, Enter shows it, A applies or revises it, R rejects an AI
  finding, E or C edits it, Backspace or Delete deletes it, and U takes back the
  last decision. Shift+Cmd+Enter or Shift+Ctrl+Enter sends the ticked
  annotations to the assistant.
- **Annotations** in the toolbar shows the boxes and pins and opens the list.
  Closing the list leaves them on the page, and a click on any pin opens the
  list again. Click **Annotations** once more to take the boxes and pins off
  the page. Adding an annotation, or clicking one in the list, brings them
  back.
- **Send to assistant** adds the ticked annotations to the assistant's message
  box as chips, for the built-in assistant or a connected CLI agent, which gets
  each one as a selection. Open annotations are ticked by default; click an
  annotation's number to change that. The text for each one is written when the
  message goes out: what you asked for, the file and lines checked again
  against the current file, the section heading, the exact text you selected
  with the words around it, the source lines and your note. A region also sends
  where it sits on the page and the text inside it.
- To send a whole section, use its subheading in the list. The send button there
  shows how many open annotations the section and its subsections have, and
  sends all of them, ticked or not. The box beside the subheading ticks or
  unticks them together. A subheading with only a file name covers the whole
  file. AI findings you haven't decided on count as open.

An annotation is saved as soon as you add it, and its source location is found
in the background. It comes from the same sync as a click in the PDF: SyncTeX
for LaTeX and Tinymist for Typst. When there is no sync, as in Markdown, or
the sync finds nothing, as for a minted code block, the annotation's text is
looked up in the project's source files instead. A region's text is also
checked against the lines the sync found, and looked up the same way when it
isn't there.

Annotations are pinned to the source, not to one PDF. After a recompile each
one follows its lines through any edits, finds where they are typeset now, and
narrows that down with its quote on the page. Typing in the editor while that
runs changes nothing, because the lines are looked up in the text the PDF was
built from. When the engine has no sync, or the PDF is out of date, the quote
is looked for on the annotation's page and the pages next to it. If the
passage can't be found, the annotation is marked **Needs placing** and stays
in the list, with its status unchanged. Choose **Place again**, select the
passage on the PDF and choose **Place here**.

Annotations are saved per project in the project's state folder, `.oleafly/`
for library projects and the linked state folder for folders opened in place.
They stay on this computer, out of Git and out of collaboration sync, and are
never written into the PDF. Exporting a whole workspace or folder as a zip takes
them along, see [ProjectLibrary.md](ProjectLibrary.md). A file that can't be read is set aside next to the
new one instead of being overwritten, and a file saved by a newer version of
Oleafly opens read-only.

Annotations and reviews work the same in the detached preview window as in the
pane. Send to assistant and Comment for coauthors open in the main window.
Review with AI also runs in the main window, and its progress and result show
next to the PDF, wherever it is. An annotation you're still writing goes with
the PDF when you detach it or dock it back.

The **Annotations** list has two more buttons in its header:

- **Review with AI** sends the document's source to the AI provider set up in
  Settings and asks for the problems a co-author would raise. The main document
  goes first, in pieces of about 15,000 characters, three at a time, up to
  about 240,000 characters in one run; the list says which files were left out.
  Findings appear as they arrive, each as a violet annotation on the passage it
  quotes, with a category (Grammar, Clarity, Notation, Unsupported claim or
  Missing citation) and, for a rewrite, the proposed text. A finding whose
  quote isn't in the source is left out, and the summary says how many were.
  While the review runs, the list shows its progress and **Stop**; a failed run
  offers **Try again**. When it ends, the summary offers **Accept all
  proposed**, **Revert all** and **Reject all**.
- **Export** saves a copy of the compiled PDF with
  the open annotations as PDF comments, which other PDF readers show. Selected
  text becomes a highlight and a region becomes a box. An annotation that
  isn't placed on this PDF becomes a note on its page. Your comment, or the
  text to put in for Replace and Insert, is the comment's text.

PreviewPane loads `PdfAnnotationsHost` and `PdfReviewHost` only while PDF
review is on, so the startup chunk carries none of this. Each host hands the
viewer its props and the toolbar its controls, and draws its cards in a slot
inside the preview.

## Review changes on the PDF

PDF review also lets you read the assistant's edits on the compiled PDF. When
a reply changes a source file of the document, the header of its
changed-files card has a **Review on PDF** button. A research task waiting
for review has one too, next to Apply.

The review opens the PDF with each change marked where it was typeset.

- Added and rewritten words get a light green tint, the same green as the Diff
  tab, and a thin red mark shows where words were taken out. The change
  you're on keeps its tint and gets a darker underline instead.
- The change you're on also gets a numbered badge in the page margin, and a
  strip under the page holds its controls. The strip starts with where the
  change sits, such as 3 of 8, then has **Accept**, **Revert**, **Comment**
  and **Original**, then **Previous** and **Next**. When the strip runs out of
  room, Previous and Next move into its More menu first, then Original. The
  strip sits below the page, which gets shorter to make room, so it never
  covers text. A change you reverted has no controls in the strip: press A
  or use its row to bring it back, or for a task, to include it again.
- **Original** adds a picture of the same passage from before the change to
  the strip, at the page's zoom, with the removed words marked and struck through. When the
  preview is wide enough for both at that zoom, the revised passage sits
  beside it under the headings Original and Revised, as in a split diff.
  Click the picture to see the original and the revised passage side by side,
  larger.
- The **Changes** panel groups the changes by file, under the same file
  headers as the Diff tab, in reading order. A click on a file's header folds
  it. Its toolbar names the turn under review, with a menu to switch to
  another turn of the conversation, or the round of a research task. It shows
  the lines added and removed, how many changes are open, accepted and
  reverted, and **Previous**, **Next**, **Accept all** and **Revert all**.
  Accept all accepts every change you haven't decided yet. Revert all reverts
  every change that isn't reverted yet, except the ones edited after the turn.
- Each row says where its change is, by page and section, and shows the
  revised text with added words tinted green and removed words struck through
  in red. A change made of several pieces shows the revised passage, with an
  ellipsis (…) in place of words far from the change, and **Original** shows
  the passage from before under it. The row you're on is tinted, has a darker
  edge and holds **Accept**, **Revert**, **Comment** and **Original**. On a
  change you reverted from an assistant turn, Accept reads **Reapply**. The
  number on each row is dark for the change you're on, green while its marks
  show on the page and grey once it's reverted. The file and lines show when
  you point at a row.
- While a review is open, a switch in the preview toolbar, left of the page
  number, picks what you see. In a small preview it shows only icons, each with its
  name as a tooltip. **Preview** is the PDF with its marks and the strip, which
  also holds **Send feedback** and, for a task, **Apply**. **Diff** fills
  the preview with the Changes panel. **Both** puts the panel to the left of
  the page and makes the page narrower, so the panel never covers a change.
  The first review opens in Both, and after that each review opens the way
  you left the switch. Both needs room for the panel and a readable page. In
  a narrow preview it's turned off, its tooltip says why, and you get Preview
  or Diff.
- In Both, drag the panel's edge to resize it. Oleafly keeps the width.
  Dragging the edge shut, or opening the outline or the annotation list,
  switches to Preview, so only one of the three is open at a time. Escape in
  the panel or on its edge moves focus back to the PDF.
- In Diff the PDF is out of sight, so the toolbar drops the page tools and
  keeps the switch, Logs, the window button and Export. J, K and the
  decision buttons still scroll the hidden PDF to the change you're on, and
  Preview opens right there. Command-F (Ctrl-F on Windows and Linux) switches
  to Preview and opens Find.
- Changes that don't show on the PDF, such as an edited source comment or a
  new macro, read **Not on the PDF** in place of a page, and you decide them
  from their row. A comment on one opens under its row. **Also changed
  elsewhere** lists text that changed only as a side effect, like an equation
  number or a reference that moved.
- Ticks beside the scrollbar show where the changes are: green for changed
  words, red where words were only taken out, and darker for the change you're
  on.
- J and K move between changes, and N goes to the next one you haven't
  decided. A accepts, R reverts, C comments, O shows the original and U takes
  back your last decision. The info button in the panel's toolbar lists the
  keys, and each button's tooltip names its own.
- While the review is being prepared, the panel shows a Preparing review line
  with the step it is on, such as compiling the version from before the
  changes.

For an assistant turn, **Revert** takes the change out of the file right
away, and **Accept** on a reverted change puts it back. A change you edited
after the turn can't be reverted here. **Comment** adds an annotation tied to
the change, and it shows in the Annotations list as well.

The page catches up by itself. A moment after your last Revert or Accept,
Oleafly compiles, even with Auto compile off, and the other changes stay
marked in the meantime. The panel says Updating the PDF until the new PDF is
marked. Reverting or reapplying a file from the assistant's
changed-files card updates the review the same way. If that compile fails,
the panel says the PDF still shows the earlier text.

**Send feedback** sends a summary of what you accepted and reverted, with
your comments and any other open annotations, to the conversation the turn
came from. That works for the built-in assistant and for CLI agents. The strip
at the bottom of the Changes panel says what it will send, such as 2 reverted
changes and 1 comment.

For a research task, the PDF on screen is compiled from the task's version of
the project, and the before is your project as it is now. Your files don't
change until you click **Apply**. It writes the changes you didn't revert plus
the other files ticked in the task's Review tab, nothing else, and its label
says so, such as Apply 5 changes and 1 other file. It sits next to Send
feedback. The ticks are shared: untick a file in the Review tab
and the PDF review leaves it out, and accepting a change in an unticked file
ticks it. Papers the task downloaded start unticked. **Apply** in the task's
dialog leaves reverted changes out too and says how many. If the dialog can't
read your review choices, it says so and keeps Apply off until **Retry** works.
After an apply, the files the task wrote show as applied, not as changed in
your project. **Send feedback** sends the task back to work in its own
workspace with your notes.

Finding the words that changed needs the PDF from before the changes. If the
PDF on screen is up to date when a turn starts, Oleafly keeps a copy of it.
If not, it compiles the earlier version in a scratch folder the first time you
open the review, and when that version doesn't compile, changes are marked by
whole lines. LaTeX changes are placed with SyncTeX and Typst changes with
Tinymist. Markdown has no sync, and Tinymist can be missing, so then each
changed line is found on the PDF by its words. A change with no words on the
page, like a formula, stays under **Not on the PDF**. Your decisions
are saved with the turn or the task, so you can close the review and pick it
up later.

The words on the two PDFs are compared in a background worker, so a long
document doesn't hold up the window. The copies and decisions live in
Oleafly's data folder, next to the turn's undo copy or the task's results, and
go away with them.

## Reliability rules

- A PDF result carries a project revision identity.
- A result is accepted only when its revision matches the current project.
- A newer failed compile does not erase the last accepted PDF. If it made a
  partial PDF, the preview shows that one until the next good compile.
- PDF bytes are transferred as binary IPC data, not base64 embedded in compile
  metadata.
- Rotation, password retry, and reload preserve the visible page where possible
  to avoid a disruptive jump during recovery.

## Implementation anchors

- `src/components/preview/PreviewPane.tsx`
- `src/components/preview/PreviewWindow.tsx`
- `src/components/preview/PreviewBody.tsx`
- `src/lib/preview-protocol.ts`
- `src/lib/preview-requests.ts`
- `src/lib/preview-workspace.ts`
- `src/lib/preview-shortcuts.ts`
- `src/lib/preview-cover.ts`
- `src/lib/use-pdf-position.ts`
- `src-tauri/src/child_windows/keep_above.rs`
- `src-tauri/src/window_commands.rs`
- `src/components/pdf/PdfViewer.tsx`
- `packages/preview/src/pdfController.ts`
- `src/features/synctex.ts`
- `src/components/preview/use-pdf-sync.ts`
- `src/components/settings/PdfSyncSettings.tsx`
- `src-tauri/src/pdf_sync.rs`
- `src-tauri/src/synctex.rs`
- `src/features/typst-sync.ts`
- `src-tauri/src/typst_sync.rs`
- `src/store/pdf-view.ts`
- `src/components/preview/use-pdf-annotations.tsx`
- `src/features/pdf-annotations/`
- `src/store/pdf-annotations.ts`
- `src-tauri/src/pdf_annotations.rs`
- `packages/preview/src/pdfMarks.ts`
- `src/components/preview/use-pdf-review.tsx`
- `src/components/preview/PdfReviewPanel.tsx`
- `src/components/preview/PdfReviewDock.tsx`
- `src/components/preview/pdf-review-dock.ts`
- `src/components/preview/pdf-review-place.ts`
- `src/features/pdf-review/`
- `src-tauri/src/pdf_review.rs`
- `src-tauri/src/pdf_annotated.rs`
- `crates/oleafly-core/src/changes/review.rs`
