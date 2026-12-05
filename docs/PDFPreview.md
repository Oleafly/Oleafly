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

Typst sync does not use SyncTeX data. It goes through the Tinymist language
server and needs Typst 0.13 or newer (Tinymist 0.13.30 or newer). With an older
Typst, the engine reports sync as unavailable, the same as Markdown, and the
controls stay hidden.

Selecting text in the PDF never jumps to the source, so copying text leaves the
editor where it is. A single click jumps.

## Annotations (experimental)

Annotations are off by default. Turn them on in Settings > Experimentation >
PDF review. The same switch gives each change in the assistant's Review list
its own Undo and Redo, as described in [AI Copilot](AICopilot.md#change-and-approval-model).

- Select text on the PDF, then pick what you want done with it. The selection
  snaps to whole words.
  - **Comment** asks for a change in your own words.
  - **Delete** asks for the passage to go. It's added straight away.
  - **Replace** asks for the passage to be replaced with the text you write.
  - **Insert** asks for the text you write to go right after the selection.
- For an equation, a figure or anything else you can't select as text, turn on
  **Annotate a region** in the toolbar and drag a box around it. The region
  keeps the text inside the box and the lines just above and below it.
- The card follows the selection while you scroll. Cmd+Enter or Ctrl+Enter
  adds the annotation and Escape cancels.
- Each annotation is drawn on the page as a tinted box with a numbered badge.
  Numbers are never reused, even after you delete one. The **Annotations**
  button lists them with their kind, status, quote, comment and where they
  come from in the source. Click one to scroll to it, click its comment to
  edit it, mark it resolved, or delete one or all of them.
- **Hide annotations** in the toolbar takes the boxes and badges off the page.
  Adding an annotation, or clicking one in the list, brings them back.
- **Send to assistant** adds the ticked annotations to the assistant's message
  box as chips, for the built-in assistant or a connected CLI agent, which gets
  each one as a selection. Open annotations are ticked by default. The text for
  each one is written when the message goes out: what you asked for, the file
  and lines checked again against the current file, the section heading, the
  exact text you selected with the words around it, the source lines and your
  comment. A region also sends where it sits on the page and the text inside
  it. An annotation is marked sent only once the message has gone out.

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
never written into the PDF. A file that can't be read is set aside next to the
new one instead of being overwritten, and a file saved by a newer version of
Oleafly opens read-only.

The detached preview window doesn't show annotations or reviews yet.

The **Annotations** list has two more buttons:

- **Review with AI** sends the document's source, up to about 60,000
  characters, to the AI provider set up in Settings, and asks for the problems
  a co-author would raise. Each finding becomes a comment annotation on the
  passage it quotes. A finding whose quote isn't in the source is left out,
  and the message after the review says how many were.
- **Export the PDF with annotations** saves a copy of the compiled PDF with
  the open annotations as PDF comments, which other PDF readers show. Selected
  text becomes a highlight and a region becomes a box. An annotation that
  isn't placed on this PDF becomes a note on its page. Your comment, or the
  text to put in for Replace and Insert, is the comment's text.

PreviewPane loads `PdfAnnotationsHost` and `PdfReviewHost` only while PDF
review is on, so the startup chunk carries none of this. Each host hands the
viewer its props and the toolbar its controls, and draws its cards in a slot
inside the preview.

## Review changes on the PDF (experimental)

PDF review also lets you read the assistant's edits on the compiled PDF. When
a reply changes a source file of the document, the line under it that counts
the changed files has a **Review on PDF** button. A research task waiting for
review has one too, next to Apply.

The review opens the PDF with each change marked where it was typeset.

- Added and rewritten words are highlighted, and a thin mark shows where words
  were taken out.
- The change you're on gets a numbered badge and a small bar with **Keep**,
  **Undo** and **Comment**. **Show before** in the bar adds a picture of the
  same passage in the PDF from before the change, with the removed words
  marked.
- The **Changes** panel lists the changes in reading order with the words that
  changed and their page. Changes that don't show on the PDF, such as an
  edited source comment or a new macro, are listed under **Not on the PDF**.
  When the preview is too narrow to show the page beside the panel, the panel
  starts closed. The **Changes** button in the PDF toolbar opens it.
  **Also changed elsewhere** lists text that changed only as a side effect,
  like an equation number or a reference that moved.
- Ticks beside the scrollbar show where the changes are.
- J and K move between changes, and N jumps to the next one you haven't
  decided. A keeps, R undoes, C comments and U takes back your last decision.

For an assistant turn, **Undo** takes the change out of the file right away.
It's the same per-change undo as the assistant's Review list, so a change you
edited after the turn is left alone. **Keep** only records your decision.
**Comment** adds an annotation tied to the change, and it shows in the
Annotations list as well.

**Send feedback** sends a summary of what you kept and undid, with your
comments and any other open annotations, to the conversation the turn came
from. That works for the built-in assistant and for CLI agents.

For a research task, the PDF on screen is compiled from the task's version of
the project, and the before is your project as it is now. Your files don't
change until you click **Apply**, which writes every change except the ones
you undid. **Send feedback** sends the task back to work in its own workspace
with your notes.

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
- A newer failed compile does not erase the last accepted PDF.
- PDF bytes are transferred as binary IPC data, not base64 embedded in compile
  metadata.
- Rotation, password retry, and reload preserve the visible page where possible
  to avoid a disruptive jump during recovery.

## Implementation anchors

- `src/components/preview/PreviewPane.tsx`
- `src/components/preview/PreviewWindow.tsx`
- `src/components/pdf/PdfViewer.tsx`
- `src/features/synctex.ts`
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
- `src/features/pdf-review/`
- `src-tauri/src/pdf_review.rs`
- `src-tauri/src/pdf_annotated.rs`
- `crates/oleafly-core/src/changes/review.rs`
