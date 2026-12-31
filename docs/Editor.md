# Editor

The editor is a CodeMirror 6 surface backed by a project-wide index. It is not
just a text box: the editor receives syntax, diagnostics, symbol, reference,
and completion data from the active document engine and the shared project
analysis services.

## Core capabilities

These nine capabilities are the editor support contract. The stable IDs and
acceptance criteria live in `test/fixtures/editor-support/contract.json` and
are exercised by `src/lib/editor-support-contract.test.ts`.

1. **Advanced syntax highlighting**: engine-aware highlighting for LaTeX,
   Typst, Markdown, and BibTeX, including math, commands, environments, and
   comments.
2. **Live reference checking**: resolves labels, references, citations,
   macros, environments, and included files across the project index.
3. **Integrated PDF viewer**: keeps the compiled artifact beside the source
   and exposes source-to-PDF navigation: SyncTeX for LaTeX, and the Typst
   language server for Typst 0.13 or newer.
4. **Live inline preview**: renders supported inline math and visual content
   without replacing the editable source representation.
5. **LaTeX command completion and syntax checking**: completes commands,
   labels, citation keys, environments, bibliography styles, and project file
   paths, while compile and parser diagnostics remain attached to source
   locations.
6. **Live grammar checking**: runs the configured offline proofing pipeline on
   prose while excluding commands, comments, and mathematical syntax.
7. **Local and global structure view**: exposes headings, symbols, labels,
   citations, macros, and file relationships for the current file and project.
8. **Citation checking and completion**: indexes BibTeX entries and reports
   undefined or duplicate references before compilation.
9. **Spellchecking**: uses the shipped dictionary contract, user additions,
   and truthful active-dialect state.

## Editing surfaces

- Code view is the canonical source surface for all engines.
- Visual editing is available for LaTeX and Typst source files. Markdown has
  its own rich-text visual editor.
- Markdown, LaTeX and Typst formatting actions operate through engine-aware
  ports; they do not infer behavior from a file extension alone.
- Vim mode, find and replace, code folding, multi-file tabs, and slash-command
  insertion are application contributions rather than editor parser logic.
- File and diff tabs share one strip in open order. Each tab has a context
  menu (Close, Close others, Close all to the left or right, Close all) and
  closes on a middle click. Tabs opened by the assistant, through its writes,
  reveals or approval requests, are tracked in the files store and marked, so
  they can be closed together. Opening such a file yourself clears the mark.
- Tabs can also sit in groups, side by side or stacked. Drop a tab on the left,
  right, top or bottom of an editor to split that group there. Drop it in the
  middle of another group's editor, or on that group's strip, to move it in.
  Drag it along its own strip to reorder. A tab's menu offers Split right and
  Split down when its group has another tab, and greys one out with its reason
  when the group has no room for it. A file lives in one group at a
  time, so opening it again brings up the group that holds it. The focused
  group is the one you last clicked, typed in or dropped into. Its file is the
  active file for compiling, the outline, the assistant and everything else,
  and new files open there. The other groups keep showing their own file, and
  clicking one focuses it. Closing a group's last tab closes the group. Groups
  are saved per project and come back when you reopen it, minus any file
  that's gone.
- LaTeX structural helpers: Enter continues `\item` lists. A description item
  comes out as `\item[] ` with the caret in the label. An empty item deletes
  its marker. When the inner list closes right below it, the item moves out to
  the enclosing list instead. Shift-Enter stays a plain newline, and Backspace
  behind a marker blanks it before deleting it.
  Enter at the end of a `\begin{...}` line writes the matching `\end`.
  `Mod-Alt-.` closes the innermost open environment and `Mod-Alt-e` surrounds
  the selection with an environment (both also in the command palette).
  `@`-prefixed math shortcuts complete Greek letters and symbols inside math
  contexts. They are a built-in snippet collection (see Snippets).
- Typst editing: `.typ` files get folding, sticky headings and breadcrumbs.
  Typing `$` writes the closing `$`, Enter continues a list, and `/` opens
  snippets. Completion covers functions, file paths, labels, packages and
  bibliography styles. Rename, Go to definition, signature help and Format
  document (typstyle) come from the Tinymist language server.
- LaTeX input pairing: typing `$` writes the closing `$` too, and a second `$`
  inside empty math opens a display block. `\(` and `\[` expand with their
  closing delimiter, and Backspace between a fresh pair removes both halves.
  Comments, verbatim blocks and an escaped `\$` are left as typed. Environment
  completions insert the matching `\end`, with a first `\item`, caption or
  column specification where the environment needs one. Environments that take
  arguments, such as `alignat`, `array`, `tabularx` and `minipage`, arrive with
  them filled in. Two toggles in Settings > Appearance > Editor control this:
  Auto-close math and Auto-close environments. Both sit under Auto-close
  brackets: switch that one off and the LaTeX pairing and the Enter `\end` go
  with it.
- Sized delimiters: a `(`, `[`, `<`, `|`, `\{` or `\|` typed after `\left`,
  `\bigl`, `\Bigl`, `\biggl` or `\Biggl` brings its closer, and `\big`,
  `\Big`, `\bigg` and `\Bigg` do the same for the glyphs that have a distinct
  closer. The caret lands between the two halves. Nothing pairs after
  `\middle`, `\bigm` or a closing command, and a `\big|` stays a single bar.
  The closer is skipped when the caret sits right in front of a word or a
  command such as `\frac`, so a `\left(` typed in front of `x^2` stays open
  for you to close by hand. Typing the closing glyph steps over the closer the
  editor wrote, an inner `(a+b)` keeps its own parenthesis, and spelling the
  whole closer out, `\right)` or `\right\}`, replaces the pending one instead
  of leaving two. Backspace between an empty pair removes both halves.
  Autocomplete offers the named delimiters as pairs too: `\left\langle`
  writes `\right\rangle` with it, `\langle` on its own writes `\rangle`, and
  once `\left\`, `\middle\` or `\right\` is typed the list narrows to the
  delimiters that can follow. Accepting `\right\rangle` while that closer is
  already pending replaces it rather than adding a second one.
- Subscripts and superscripts: in LaTeX math, a script that gets longer than
  one character gets braces as you type. `x^10` becomes `x^{10}`, `x_ij`
  becomes `x_{ij}` and `x^-1` becomes `x^{-1}`. Brackets, commands with
  arguments, and a sign in front of a command or another script are grouped
  too: `a^(0)` becomes `a^{(0)}`, `x_\mathrm{max}` becomes `x_{\mathrm{max}}`,
  `x^\frac{1}{2}` becomes `x^{\frac{1}{2}}` and `e^-x^2` becomes `e^{-x^2}`.
  Letters and digits go inside the braces, and a number stops at the first
  letter, so `x^2y` stays as you typed it. Anything else, such as a space, an
  operator, `$`, `\` or Enter, lands after the closing brace, so `x^ab + c`
  comes out as `x^{ab} + c` and `x^n+1` stays as typed. Under `\sum`, `\prod`,
  `\lim`, `\max` and the other operators that take limits, `=`, `,` and
  relations stay in the subscript: `\sum_i=1^n` becomes `\sum_{i=1}^n` and
  `\lim_n\to\infty` becomes `\lim_{n\to\infty}`. Typing `}` steps over the
  brace, and also closes the argument around the script when that is still
  open, so `\frac{x^10}{2}` comes out as `\frac{x^{10}}{2}`. A Backspace that
  leaves one character removes the braces, and undo right after they appear
  puts back what you typed. When the next script cannot belong to the same
  base, the last letter becomes a new base instead, so `x_iy_i`, `a^nb^n` and
  `\sum_{i=1}^nx_i` stay as typed. A superscript `T` or `H` reads as a
  transpose, so `X^TX` is left alone. Text arguments such as `\text{...}`,
  `\label{...}` and `\ref{...}` are never changed. In Typst, `x^10` is
  already one superscript and `x^ab` is a variable name, so only a leading
  sign and limits get grouped there: `x^-1` becomes `x^(-1)` and `sum_i=1`
  becomes `sum_(i=1)`. If you'd rather keep `+`, `-` and `/` in the script,
  so that `e^x+y` becomes `e^{x+y}` (`e^(x+y)` in Typst), turn on Settings >
  Appearance > Editor > Keep operators in subscripts and superscripts. A space
  before the operator still ends the script, as in `e^x +y`, and a script on
  the operand after the operator gives it its own base, so `x_1+x_2` and
  `a^2+b^2` stay as typed. To turn grouping
  off, use Brace subscripts and superscripts in the same place, or switch off
  Auto-close brackets.
- Turning the syntax check off: a comment line that reads `%novalidate` and
  nothing else silences the LaTeX syntax check for the whole file, wherever
  it sits. `%begin novalidate` and `%end novalidate` silence a region, and
  the text between them is not read at all, so an environment that generated
  code opens in there is never reported as unclosed. A `.bib` file uses two
  percent signs for the same three markers. The marker has to be the whole
  comment, so `% novalidate later, not yet` stays an ordinary comment. The
  project index reads the same markers, so the LaTeX syntax findings it
  contributes go quiet along with the editor's. Compile errors, spelling,
  grammar and the reference and citation checks carry on as before.
- BibTeX inside LaTeX: a `filecontents` or `filecontents*` environment that
  writes a `.bib` file has the colors of a `.bib` file. Entry types, keys and
  field names each get their own. An entry pasted straight into a `.tex` file
  gets them too if its line starts with a type BibTeX or biblatex knows, such
  as `@article{`, so an email address or `\@` in a macro never sets it off. The
  LaTeX syntax check reads such a block as BibTeX. The `%` in a web address there
  isn't a comment, and an entry that never closes is marked at its opening brace.
- Right-to-left text: a line written in Persian, Arabic, Hebrew or another
  right-to-left script starts at the right edge on its own. There is nothing
  to turn on. This covers LaTeX, Typst and Markdown in Code and Visual view,
  BibTeX, diffs, notes, comments and the assistant's chat. Oleafly's own menus
  and panels stay left to right.

  In the source editor, a command follows the script of its own name and never
  the text in its arguments:

  - `\title{عنوان}` starts at the left, with its brackets around it and the
    title inside reading from the right. A command with a Persian or Arabic
    name, such as `\متن{...}`, starts at the right.
  - In a right-to-left sentence, `\textbf{مهم}` stays in one piece with the
    command on its left. If the command wraps onto a second row, only its name
    stays apart and its text reads on with the sentence.
  - A line goes by the words outside its commands, math, code, citation keys
    and links. `\item مورد` starts at the right. Options such as
    `pdftitle={...}`, display math, verbatim text and code blocks stay at the
    left.
  - A table row goes by its first cell, and every cell keeps its place. A
    comment picks the side only when it has the line to itself. A blank line
    follows the line above it.
  - A sentence that starts with a Latin word, such as "LaTeX یک سیستم
    حروف‌چینی است", still starts at the right when most of its words are
    right-to-left. To choose a side yourself, start the line with a
    right-to-left mark (U+200F) or a left-to-right mark (U+200E).

  Typst functions work the same way. Visual view hides command names, so a
  heading there goes by its text, and drawn tables keep their first column on
  the left. Home and End go to the first and last character of the row in the
  order you typed them. `markup-direction.ts` in `packages/editor` reads a line
  into nested parts, `text-direction.ts` hands them to CodeMirror as bidi
  isolates, and `bidi-view.ts` corrects how CodeMirror finds the ends of a row
  and reads scripts such as Adlam.
- Rich hovers: references whose label sits in a math environment render the
  equation (KaTeX), `\includegraphics` targets show a thumbnail, and labels
  display their number and page from the last successful compile. Label
  completions carry the same compile-derived number.
- Word count (toolbar popover and command palette) uses the spellchecker's
  prose mask, so math bodies, verbatim blocks, and machine arguments are not
  counted; a non-empty selection adds a selection count.

## Status line

A thin line under the source editor shows facts about the open file. It has
three groups. The left one says where you are, the middle one is about the
writing, and the right one is about the file.

- Position: `Ln 64, Col 83`. With text selected it adds the number of
  selected characters, as in `Ln 64, Col 83 (120 selected)`. A click opens Go
  to line.
- Problems: the errors, warnings and info messages of the last compile, the
  same numbers the Logs view shows. When there are none it shows a green
  check and "No problems". A click opens the Logs view.
- Words: the words in the open file. With text selected it reads
  `12 of 967 words`. The count waits until you stop typing for 400 ms and
  runs when the app is idle. Files over 500,000 characters get no count. A
  click opens the Project info panel above the word count, whatever kind of
  file is open.
- Spelling and Proofreading: the number of spelling issues and of grammar
  and style issues in the open file. They show only when there is something to
  report. A click selects the next issue in the editor, or opens the spelling
  settings when there is none to go to.
- Engine: the project's engine, such as XeLaTeX or Typst. A click opens the
  compile options.
- Spaces: the indent size. A click opens a menu with 2, 4 and 8 spaces. It
  changes the same setting as Settings > Appearance > Editor > Tab size.
- UTF-8: files are always read and written as UTF-8. It isn't a button. A file
  in an older encoding is converted first, see
  [Files in older encodings](#files-in-older-encodings).

The line shows for text files in Code view. In Markdown's Visual view it
leaves out the position and the spaces. It doesn't show for PDFs, images,
boards, sheets, diffs or files that aren't text, or in zen mode. With split
editors it belongs to the focused one.

Go to line opens from the position, from Ctrl+G or from Ctrl+Alt+G (Cmd+Alt+G
on macOS). It takes a line (`42`), a line and a column (`42:7`), a move from
the current line (`+5` or `-5`) or a share of the file (`50%`). The range of
lines shows under the field. Enter jumps there and puts you back in the
editor. Escape or a click outside closes it and leaves the cursor where it
was. An entry it can't read turns the field's border red. Without the status
line, in zen mode for example, the box opens at the bottom left corner of the
editor.

In a narrow pane, items that don't fit move into a More menu at the right
end. They leave in this order: UTF-8, Spaces, Engine, Proofreading, Spelling
and Words. The position and the problems stay longest. More shows only while
something is hidden.

## Visual editor

Visual mode is the same editor with a different set of decorations. The
`.tex` file is still the only copy of your work. The toolbar toggle switches
between Code and Visual, and the choice is remembered per project. Line
numbers, folding, find and replace, spelling, grammar and the compile
diagnostics all keep working.

Markup is hidden while you read and comes back while you write. Put the
cursor inside a heading, an equation or a command and its source appears on
that line, with syntax colours. Move away and the rendered form returns.
Everything below behaves that way, so there is no separate edit step and
nothing to commit.

What renders:

- Sectioning commands from `\part` to `\subparagraph` as headings, sized by
  level.
- Inline math and display math through KaTeX. Display environments such as
  `equation`, `align`, `gather` and `multline` become centred blocks.
- Footnotes and endnotes as a small grey marker.
- Theorem-like environments, including ones declared with `\newtheorem`,
  with the name in bold, the optional title in parentheses and a rule across
  the line. `\theoremstyle` decides whether the body is italic.
- `\textcolor` and `\colorbox` in their colours, named, HTML, `rgb`, `gray`
  and `xcolor` mixes alike.
- `figure` and `table` environments as a panel. The `\centering` line is
  hidden, the caption shows as its text and the label as a small chip.
- `\includegraphics` as the image itself, resolved from the project the way
  LaTeX resolves it. An edit button opens the figure dialog to swap the image
  or change its width.
- `tabular` as a grid you can type into. Select a cell and a toolbar appears
  above the table for rows, columns, alignment, border styles including
  booktabs, the caption, the label and merged cells.
- Lists with their markers, quotes on a shaded panel, `verbatim` and
  `lstlisting` as monospace panels, and `abstract` with its heading.
- Citations, references and labels as chips, links underlined, `\LaTeX` and
  `\TeX` as their logos, `~` as a space you cannot break, and the usual
  character and spacing commands as the characters they produce.

Everything before `\begin{document}` collapses into a "Show document
preamble" bar at the top. Click it to expand the preamble in place, click
again to collapse it. `\end{document}` becomes a centred "End of document"
bar. Both show their source when the cursor is on them, and a file opens with
the cursor after the preamble.

Above the editor, a breadcrumb bar names the file and the sections the cursor
sits in, for example `main.tex > Widgets > Rendering > Inline and display
math`. Click a crumb to jump to that heading. The bar is there in Code mode
too.

In both modes, the math preview shows the rendered result of the equation the
cursor is in. Its menu can hide the preview until you leave the equation, or
switch it off entirely. Settings > Appearance > Editor > Math preview brings
it back.

Rendered math uses the commands your document defines. That goes for the math
preview, equations in Visual view, and the equation shown when you point at a
reference. Oleafly reads `\newcommand` and its variants, `\def`, `\let`,
`\DeclareMathOperator`, `\DeclarePairedDelimiter` and
`\DeclarePairedDelimiterX`, and `\NewDocumentCommand` with `m`, `o`, `O{}` and
`s` arguments. It finds them in the main document, in every file that document
reads, and in `.sty` and `.cls` files kept in the project. A Markdown file uses
the ones written in the file itself. When a project holds several documents, a
chapter uses the macros of the document it is compiled with.

- A change shows a moment after you stop typing, and only the equations that
  use that command are drawn again.
- When a command is defined twice, the later definition counts everywhere in the
  document.
- A definition that KaTeX, which draws the previews, can't handle is left out.
  If it replaces a command KaTeX knows, the preview shows KaTeX's own version.
  Otherwise it names the command it couldn't draw. The PDF isn't affected.
- Commands that come from a package in your TeX distribution, such as `\qty` from
  siunitx, are not read.

Pasting formatted text from a browser or an office suite converts it to
LaTeX. Pasting or dropping an image file saves it into the project and inserts
a figure snippet. The image goes in the `figures/` folder beside the main
document, or the one in the project root, or next to the main document when
neither exists.

Every toolbar action writes ordinary LaTeX into the document, in Visual mode
exactly as in Code mode. Insert figure opens a dialog where you choose an image
from the project or import one, then set its width, caption and label. Type
part of a file or folder name in the search box to narrow the list. The Grid
tab puts several images side by side. A slider sets the number of columns, and
the LaTeX the grid writes is shown, highlighted, as you build it.

Markdown files keep the rich-text visual editor they have always had.

Typst files have a visual mode too. It renders headings, emphasis, lists,
math, images, editable tables, reference chips and footnotes, and shows the
source where the cursor is.

## LaTeX controls at a glance

The LaTeX toolbar keeps common source operations close to the editor. It does
not replace the source: each action inserts ordinary LaTeX that remains
readable in Git and other editors.

| Group | Available controls |
| --- | --- |
| Modes and history | Code view, Visual view, undo, redo |
| Structure | Seven heading levels, from `\part` through `\subparagraph` |
| Inline text | Bold, italic, underline, and monospace text |
| References | Links, citations, cross-references, and footnotes |
| Blocks | Quotes, figures with captions and labels, tables, itemized and numbered lists, `equation`, `align`, and fractions |
| Intelligence | Go to definition, find references, and project-wide rename |
| Symbols | A searchable palette with 236 unique commands across 13 categories |
| Project tools | Draw a diagram, LaTeX packages, Document insights, and Document settings |

<div align="center">
  <img src="assets/readme/latex-editor-toolbar.png" alt="Oleafly LaTeX editor toolbar with formatting, references, figures, tables, lists, equations, and symbol controls" width="100%" />
</div>
<p align="center"><em>Insert common LaTeX structures without leaving the source editor.</em></p>

The symbol palette groups Greek letters, operators, relations, arrows, set
theory, logic, calculus, functions, brackets, accents, dots and spacing, and
miscellaneous symbols. Search by symbol or command, then insert it at the
current cursor. The full [symbol catalog in the README](../README.md#a-searchable-latex-symbol-palette)
lists every category and command. Right-click a symbol to keep it under
**Favorites**, and the ones you insert often collect under **Most used**. Both
lists stay on this computer. In a `.typ` file the palette shows and
inserts Typst symbol names. The Typst toolbar has the same insertion tools as
the LaTeX one.

<div align="center">
  <img src="assets/readme/latex-symbols.png" alt="Oleafly searchable LaTeX symbol palette with categorized mathematical commands" width="100%" />
</div>
<p align="center"><em>Browse or search the symbol catalog, then insert the command where you are writing.</em></p>

## Writing in Code view

These work in the source editor. The commands are in the command palette, and
Settings > Keyboard Shortcuts > Editor keys can give each one a key.

### Moving through math

- Tab inside brackets jumps past the closing one, and at the end of a formula it
  leaves the math. It works for `( )`, `[ ]`, `{ }`, `\{ \}`, `\left \right`
  pairs and every kind of math delimiter.
- With Fast math on, Tab moves to the next cell in a matrix, an `align`, a
  `cases` or another aligned environment, and writes the `&` when there is no
  next cell. Enter starts a new row with `\\`. An empty last cell or row leaves
  the environment, and Shift-Enter leaves it from anywhere.
- With Fast math on, brackets around a fraction, a sum, an integral or a matrix
  become `\left` and `\right` as you type. One undo takes that back.
- Settings > Appearance > Editor turns each of these off. A snippet's own fields
  and an open completion list still get Tab first.

### Tables

Right-click inside a `tabular`, `tabularx`, `tabular*` or `longtable` and choose
**Table**, or search for "Table" in the command palette. You can add, delete and
move rows and columns, cut, copy and paste a column, set a column's alignment,
apply booktabs, full or no borders, and line up the `&` signs. Moving or deleting
a column changes the column specification with it. A copied column pastes into a
spreadsheet, and columns from a spreadsheet paste into a table, which grows when
it needs more rows. Every change is one undo step. A column with merged cells has
to be split first.

### Sections

**Move section up** and **Move section down** swap a section, with everything in
it, with its neighbour of the same level. **Raise section level** and **Lower
section level** change a section and the sections inside it, so `\section`
becomes `\chapter` or `\subsection`. They are in the command palette and when you
right-click a heading in Outline or Structure, and work in LaTeX, Typst and
Markdown. On Windows, Ctrl-Alt-Left and Ctrl-Alt-Right raise and lower.

### Synonyms

Right-click a word and point at **Synonyms** to replace it. Capital letters
carry over. English works right away and offline, from a list built from the
public-domain Moby Thesaurus (`scripts/build-thesaurus.mjs` picks and ranks the
words). For another language, Oleafly uses the thesaurus files of LibreOffice when
that is installed. Otherwise **Add a thesaurus file** takes a LibreOffice
dictionary (`.oxt`) or a MyThes file (`th_*.dat`) and keeps a copy in Oleafly's
own folder. The language is the one spelling uses for the document.

### Bookmarks, folds and marks

- Ctrl-F7 (Command-F7 on macOS) sets a bookmark on a line, and F7 and Shift-F7
  move between them, through every file of the project. A bookmark stays with its
  line while you edit. Bookmarks are kept on this computer.
- `% region Notes` and `% endregion` make the lines between them foldable, and can
  nest. In Typst write `// region`, in Markdown `<!-- region -->`. TeXstudio's
  `% BEGIN_FOLD` and `% END_FOLD` work too.
- A BibTeX entry that takes up several lines folds, both in a `.bib` file and
  inside a `.tex` file. So does a LaTeX brace group, such as the body of a
  `\newcommand`, and a long list of options in square brackets. Escaped braces
  and braces in comments don't count. An entry or a group that never closes has
  no arrow.
- Ctrl-Shift-[ (Command-Option-[ on macOS) folds the block around the cursor, and
  pressing it again folds the next one out. Ctrl-Shift-] opens the block again.
- When you fold the block the cursor is in, the cursor waits at the end of the
  block's first line. Opening the block puts it back where it was. A click on an
  arrow leaves the keyboard in the text, and every pane of a split has arrows.
- **Number this equation** in the context menu turns `\[ \]` into a numbered
  `equation`, or takes the number off again, for `align` and `gather` too.
- **Highlight**, **Strikethrough** and **Insert page break** are commands for
  LaTeX, Typst and Markdown. In LaTeX, highlighting writes `\hl` from the `soul`
  package, and strikethrough writes `\sout` from `ulem`.
- Moving, copying or deleting a line in a list such as `1.` `2.` `3.` renumbers
  the list in Typst and Markdown.

### The current block and changed lines

Two settings in Settings > Appearance > Editor use a narrow column beside the
line numbers. Both are off until you turn them on, and the column isn't there
without them.

- Current block rail draws a line from `\begin` to `\end` of the environment
  around the cursor, and it moves with the cursor. Current block and parent adds
  a fainter line for the environment one level out. In BibTeX the line covers the
  entry. In Typst it covers a block that starts with `#` on a line of its own.
  Point at the line to see the name and where it runs, such as
  `proof · lines 870–912`. A click goes to the end, and another click comes back
  to the start. If the `\end` is missing, the line is dashed and fades out below
  the cursor.
- Changed-line marks put `+` beside a line you added, `~` beside a line you
  changed and a short bar where lines are gone. Oleafly compares with the file as
  it was when you opened it in this session, so saving doesn't clear a mark but
  undoing the change does. Your co-authors' edits in a shared project get no
  marks.

### Guides, bracket colors and the minimap

These three are in the same place and also start switched off. Visual mode
doesn't show them.

- Indentation guides draw a thin line at each level of indentation. The level the
  cursor is in is a bit darker. A long line that wraps continues at the indent it
  started with.
- Bracket pair colorization gives both halves of a pair one of three colors from
  the editor theme, by how deep the pair is nested. Brackets in comments or
  verbatim text, escaped ones such as `\{` and brackets with no partner keep
  their normal color.
- Minimap draws a small picture of the file at the right edge, next to the outline
  marks. Click it or drag it to scroll. It hides when the editor is less than
  480 pixels wide.

### Previewing a part

**Preview this code** in the context menu, or **Preview the selected code** in
the command palette, compiles the selection with the document's own preamble and
shows the result above the text. Without a selection it takes the environment or
formula around the cursor. It works for tables, TikZ pictures and packages that the
math preview can't draw. The preview is a copy, so the PDF doesn't change.

### Replacing in the whole project

Ctrl-Shift-H (Command-Shift-H) opens **Find and replace in the project** with the
selected text. It lists every match, with the new text beside the old, and you can
leave a file out by unticking it. Match case, whole word, regular expressions with
`$1`, and a file filter such as `*.tex` narrow it down. Nothing changes until you
replace, and the message afterwards has an **Undo** for all files. It still works
when you have typed something since. A match you changed yourself stays as it is.

### Files in older encodings

Oleafly works with UTF-8. When you open a project with files in an older encoding,
such as Latin-1 or Windows-1251, it guesses each file's encoding, shows a few
lines so you can check the letters, and converts them when you agree. It updates
`\usepackage[latin1]{inputenc}` and `% !TeX encoding` lines to match, keeps the line
endings, and keeps the originals in its data folder.

## Proofreading

- LanguageTool can check grammar in more than thirty languages. Turn it on in
  Settings > General and choose a server: one on this computer
  (`http://localhost:8081`), languagetool.org, or your own address. With a server
  on this computer the text never leaves it. The other two receive the prose of
  the open file, without commands, math and comments, and a server outside your
  network needs https. English stays with Harper unless you choose LanguageTool
  for it. The requests go through `src-tauri/src/language_tool.rs`, and offline mode
  allows only a server on this computer.
- `% !TeX spellcheck = de-DE` near the top of a file, or of the main document,
  sets the spelling language, as in TeXstudio. It wins over the project's choice.
- Two checkers share one worker pass. Hunspell owns spelling against the
  selected dictionary pack. Harper owns grammar and style.
- Five dictionary packs ship with the app: English (United States, United
  Kingdom, Australia), German and French. The rest of the list, more than
  sixty languages, downloads on demand and then stays on disk, so it works
  offline afterwards. Every download is checked against its published
  SHA-256 before it is used, and a language that is not installed says so
  instead of falling back to another one.
- A project can pin its own spell-check language in the Project info panel.
  The choice lives in `project.json`, travels with the project, and overrides
  the app setting for that project only. The grammar checker's English
  dialect still follows the app setting.
- LaTeX reaches Harper through a prose mask the same length as the source, so
  a lint span is already a document offset. Markup that reads as a noun in the
  sentence, such as a citation, a reference, a `\gls` term or inline math,
  becomes a placeholder noun padded with spaces. Markup that prints nothing,
  such as an opaque environment, display math, a comment or a preamble
  command, becomes spaces. Prose arguments stay: `\section{}`, `\emph{}`,
  `\textbf{}`, `\caption{}`, `\footnote{}` and `\item[]` keep their text
  while the command name and braces go.
  Deleting markup instead of replacing it used to join the words on either
  side and manufacture findings that were not in the document.
- A finding is shown only when it sits entirely in prose the mask kept. One
  that reaches across a masked construct or a placeholder is dropped, because
  its suggestion would rewrite the markup underneath.
- Doubled words are checked by Oleafly itself, under Harper's rule name
  `RepeatedWords`, with the same code in the app and in `oleafly lint`
  (`packages/editor/src/repeated-words.ts` and
  `crates/oleafly-lint/src/proofread/repeated.rs`, kept in step by a shared
  golden). Harper skips a doubled word that can be more than one part of
  speech, so it missed common research words such as "action action" and
  "model model", and it flagged a heading followed by the same word. The check
  reads the source: two or more equal words with only spaces or one line
  break between them. A paragraph break, a Markdown or Typst heading or list
  line, markup such as `&`, a brace or a comment, or a word that is part of a
  name, path or identifier ends the run. Initials such as "J J Thomson" and a
  few doubles written on purpose ("log log", "long long") are left alone. Any
  other Harper finding on a doubled word is dropped, so each place gets one
  underline. `oleafly lint --fix` repairs a repeat only when Harper's own rule
  reports it too, because "to address address problems" can be right.
- Typst gets its own prose mask, like LaTeX, so grammar checks the same text
  that spelling does. Markdown and plain text use the existing masks.
- Harper is tuned for chat and email. The academic profile in
  `src/lib/proofreading/lint-profile.ts` turns off the rules that fight
  scholarly prose: sentence length, hedging, contractions, shorthand
  expansion, comma style, dash style, and the whitespace rules that a masked
  document always trips. Each profile rule carries a one-line reason and an
  example of what it would flag, and Settings shows both next to a switch.
  Settings keeps two lists on top of it, one of rules the writer turned off
  and one of profile rules they turned back on.
- When a Harper call fails, the worker throws that engine instance away and
  builds a new one for the next pass, because a panic inside the WebAssembly
  module leaves the old instance unusable. The failure reason goes to the
  console once. `HARPER_PANICKING_RULES` in `lint-profile.ts` lists rules that
  are forced off for the pinned Harper release (BoringWords in harper.js
  2.10.0). A test against the installed Harper fails when the rule stops
  panicking, which is the cue to unblock it.
- A partial pass, where one engine finished and the other did not, is not
  announced with a toast. The Project info panel keeps the counts, and the
  worker logs the reason. Errors that need a retry keep their sticky toast.
- Deferred, not planned for 0.4.1: a general way to mute an informational
  notice from the toast itself, with a Settings list of muted notices and a
  reset button (toasts that need action would stay unmutable), and an upstream
  report of the BoringWords panic to the Harper project.
- A finding is only ever as wide as the thing it is about. A spelling finding
  wider than 40 characters, or one that crosses a line, is dropped. A grammar
  finding stops at the end of its sentence and at 300 characters. The same
  word cannot be reported more than 20 times in one document.
- The card names what was found. Spelling says "Not in dictionary" or offers a
  replacement; everything else shows the checker's own message with the rule
  name under it.
- Dismissing. The card lists its actions as rows with an icon each. A
  misspelling can be ignored in this project (the project dictionary),
  ignored everywhere (the personal dictionary), or ignored for now, which
  covers this document until the app restarts. A grammar finding can be
  ignored in this project, which the project remembers by rule plus a digest
  of the sentence, or its rule can be turned off everywhere.
  Dismissing clears every finding over the same text, since removing one can
  reveal another underneath. Those cleared findings stay hidden for the rest
  of the session, so the next pass does not bring them back.
  A selection too long or too strange to store as a word is hidden for the
  session instead, with a toast saying so. Nothing is ever a silent no-op.
- Settings > Dictionary lists the rules the writer turned off and the number
  of findings dismissed in the open project, and takes either back. Under
  them it lists every rule the academic profile turns off, each with a switch
  that turns it back on.

## Snippets

One snippet library serves LaTeX, Typst, Markdown and BibTeX.
The slash menus, the `@` math shortcuts and the packs are snippets like the
ones you write, so each one can be turned off, changed or restored in
Settings > Automation. Commands of your own live beside them, see
[Actions](Actions.md).

- A snippet fires in one of four ways. With a shortcut of its own, see
  Shortcuts below. From the list: symbol triggers
  (`/table`, `@a`) appear in the completion list as you type, and word
  triggers (`fig`) appear with Ctrl+Space. With Tab: type a trigger set to
  With Tab and press Tab. As you type: a trigger set to As you type expands
  the moment its last character is typed.
- Snippet hints. While you type the start of a Tab trigger, the rest of it
  appears in dim text with a chip naming the snippet. Tab inserts exactly
  that snippet. A hint shows only for a complete trigger, or for two or more
  letters that lead to one snippet (or to a shortest trigger that every other
  candidate starts with). No hint shows while the completion list is open,
  and none inside a snippet's fields. Escape hides the hint for that word
  until the next space.
- Snippet hints beat AI suggestions. The AI is not asked while a hint shows
  or while a complete Tab trigger sits at the caret. A hint replaces an AI
  suggestion already on screen, and an AI reply that arrives late never
  replaces a hint.
- Tab order, highest first: move to the next field of an active snippet (the
  list wins inside a choice or project field while it is open), accept the
  highlighted completion, insert the hinted snippet, expand a Tab trigger,
  accept an AI or word suggestion, indent. Shift-Tab moves to the previous
  field. In Vim normal mode none of this applies.
- Fields. Tab and Shift-Tab move through a snippet's fields. Fields can hold
  a default, offer a list of choices, follow another field (a label that
  follows the caption, through `${4/slug}`), or list the project's images,
  labels, citation keys, references or files. Snippets nest: a snippet
  inserted in a field is filled first, then Tab returns to the outer one.
  Escape leaves the fields and keeps the text. A co-author typing elsewhere
  never ends your fields. An edit that swallows a whole field and more, such
  as replacing all the text, ends the snippet. With several cursors, every
  cursor gets its own copy and its own fields, and Tab moves through them
  together.
- Shortcuts. A snippet can have a shortcut, set in Settings > Automation or
  while you save a selection as a snippet. Press it with text selected to wrap
  the text, or with nothing selected to insert the snippet and type inside it.
  It works in Code and Visual mode, with several selections, and in every file
  of the snippet's languages.
  - Use `$SELECTION` for the place of the text, as in `\hl{$SELECTION}`,
    `\textcolor{red}{$SELECTION}` or `#highlight[$SELECTION]`. A snippet
    without it, such as `\section{$1}`, gets the text in its first empty
    field. One with no room for text, such as `\ldots`, replaces the
    selection.
  - Press the shortcut again to take the wrapping off. This works for snippets
    that stay on one line and have nothing left to fill in. Among several
    selections, those that already have the wrapping keep it while the others
    get it.
  - Spaces and line breaks at the ends of a selection stay outside, so
    `**word** ` never becomes `**word **`.
  - Several snippets can share a shortcut. The one for the file's language and
    for the text at the cursor runs, such as `\hl` in text and `\mathcolor`
    in math. One limited to an environment with `inEnvironments` comes first
    there.
  - A snippet can take over a fixed key of the editor, such as Shift+F3, and
    Settings says what it replaces. Shortcuts of the app and of actions keep
    their keys. Change those in Settings > Keyboard Shortcuts first.
  - In Vim mode, a snippet with something to fill in starts insert mode.
- Finding a snippet. `F9`, the command palette (`/snippets`) and Wrap with in
  the editor's context menu show the snippets that wrap text first while text
  is selected, with their shortcuts.
- Wrap text. This collection wraps a selection in highlight, color,
  strikethrough, small caps, quotation marks, a footnote, a block quote, bold
  symbols, braces and more, written for LaTeX, Typst and Markdown. Quarto and
  Calepin documents also get code cells, and Quarto gets callouts. None of them
  has a shortcut until you set one.
- Selections. Select text, type a trigger over it and press Tab, pick the
  snippet from the list, or let an As you type trigger finish. The snippet
  gets the text you typed over as `${TM_SELECTED_TEXT}` (also `${SELECTION}`
  or `${VISUAL}`), the way VS Code does it, so
  `\hl{${1:${TM_SELECTED_TEXT}}}` turns a selected word into `\hl{word}`.
  Later lines of a selected paragraph get the indentation of the snippet line
  they land on.
- Visual snippets. A snippet with `"visual": true` and a one-character
  trigger wraps the selection the moment you type that character over it,
  like the visual snippets of Obsidian's LaTeX Suite. With
  `{"prefix": "U", "body": "\\underbrace{${VISUAL}}_{$1}", "visual": true, "where": "math"}`,
  selecting `a+b` in math and typing `U` gives `\underbrace{a+b}_{}`. A visual
  snippet never fires without a selection and needs As you type to be on.
- Where As you type snippets fire. Each one fires only where it is allowed,
  and most only in math. Math is found from the start of the paragraph.
  Nothing fires in comments, verbatim, command names, `\label`, `\ref`,
  `\cite`, `\url` or `\texttt` arguments, or while an input method is
  composing.
  Characters typed with AltGr count as ordinary typing. Undo right after an
  expansion, or Backspace, gives back exactly what you typed.
- Fast math. The Fast math packs for LaTeX and Typst hold Castel-style
  triggers such as `//` for a fraction, `x1` for `x_1`, `sr` for a square,
  and `xhat` for `\hat{x}`. They ship turned off. Turn them on from the editor
  toolbar, the command palette (Toggle Fast math) or Settings > Automation.
  After a letter, `x/` already starts a fraction, so `//` works after a space
  or an operator.
- Shared snippets. A project can bring its own: every `*.code-snippets` file in
  the project folder, its `.vscode` folder or its `snippets` folder is read, so
  co-authors get the same snippets from Git or a shared folder. They show under
  This project in Settings > Automation. Save as snippet can write to them.
- Formulas. `${=...}` works out text when the snippet is inserted. It knows
  numbers, text, the captures of a `re:` trigger as `[[0]]`, `[[1]]`, arithmetic,
  comparisons, `a ? b : c`, `for(i, 1, 3, ..., ', ')`, `field()` for a new field,
  and `upper`, `lower`, `length`, `pad`, `round`, `floor`, `ceil`, `abs`, `min`,
  `max`, `number` and `date`. So `re:iden(\\d)` can write an identity matrix of
  any size. It is a small language of its own, not JavaScript, so a snippet from
  someone else can't run code.
- `inEnvironments` and `notInEnvironments` limit a snippet to certain
  environments, such as `["align", "tikzpicture"]`. The snippet editor has a field
  for each.
- Insert snippet in the command palette (`/snippets`) lists every snippet,
  the open file's language first, with a preview. Save as snippet in the
  editor's context menu turns a selection into a snippet and suggests which
  parts should become fields.
- VS Code snippets. Oleafly reads every VS Code snippet variable:
  `TM_SELECTED_TEXT`, `TM_CURRENT_LINE`, `TM_CURRENT_WORD`, `TM_LINE_INDEX`,
  `TM_LINE_NUMBER`, `TM_FILENAME`, `TM_FILENAME_BASE`, `TM_DIRECTORY`,
  `TM_DIRECTORY_BASE`, `TM_FILEPATH`, `RELATIVE_FILEPATH`, `CLIPBOARD`,
  `WORKSPACE_NAME`, `WORKSPACE_FOLDER`, `CURSOR_INDEX`, `CURSOR_NUMBER`, the
  `CURRENT_*` date and time variables with `CURRENT_SECONDS_UNIX` and
  `CURRENT_TIMEZONE_OFFSET`, `RANDOM`, `RANDOM_HEX`, `UUID`, `LINE_COMMENT`,
  `BLOCK_COMMENT_START` and `BLOCK_COMMENT_END`. The file paths are paths
  inside the project, and the workspace variables give the project's name.
  Transforms take `upcase`, `downcase`, `capitalize`, `camelcase`,
  `pascalcase`, `kebabcase` and `snakecase`, and run their else branch when
  the expression doesn't match. An unknown `${name}` becomes a field holding
  its name, as in VS Code. A bare `$name` that is not a variable stays as
  text, so `$x$` math needs no escaping. A file named after a language, such
  as `latex.json`, `typst.json`, `markdown.json` or `quarto.json`, applies to
  that language only, as in VS Code. In a `scope`, `quarto`, `rmd` and
  `rmarkdown` mean Markdown, and `doctex`, `latex-expl3`, `rsweave`,
  `jlweave` and `pweave` mean LaTeX. To keep a snippet to Quarto or Calepin
  documents, choose that language in Settings, or write
  `"languages": ["quarto"]`.
- Import. Add packs or import in Settings > Automation reads VS Code snippet
  files. It also reads a `keybindings.json` and brings over the shortcuts that
  insert a snippet. Import on the Actions tab reads macros and tags from
  TeXstudio and Texmaker. They keep their shortcuts, except those the app uses,
  and wrap the selected text as they did there. For Texmaker's tags those are
  Shift+F1 to Shift+F10.
- Text expanders. Raycast, Alfred, TextExpander, aText, Typinator and
  Espanso work in Code and Visual mode and in notes. Most of them delete the
  abbreviation with Backspace and then paste the expansion. On macOS the
  app's Edit menu runs that paste at once, while the Backspaces still wait
  their turn in the web view, so the paste could land first and the
  Backspaces then ate its end ("msas" became "msasM"). Every key event
  carries the time it was pressed, so when keys pressed before a paste
  arrive after it, the editor takes the paste back, applies those keys, and
  pastes again once the paste shortcut is released.
- Files. Your snippets are JSON files in the `snippets` folder of the
  Oleafly data folder, in VS Code's snippet format with optional extra keys.
  `keys` is the shortcut, such as `"Shift-F1"` or `"Mod-Alt-h"`, where `Mod`
  is Command on a Mac and Ctrl elsewhere.
  `_state.json` there holds which collections are off and your changes to
  built-in snippets. Settings export and import carry the folder. Use counts
  stay on the device.

## Editor settings

Settings > Appearance > Editor holds the editor's own preferences. All of
them are stored locally, survive a reload, and go back to their defaults with
Reset to defaults at the foot of Appearance.

- Keybindings: Default, Vim or Emacs. See
  [KeyboardShortcuts.md](KeyboardShortcuts.md) for what each mode binds.
- Use the app font: off by default. When it's on, the editor uses the App
  font and App font size, and the Editor font and Editor font size settings
  are locked until it's turned off again.
- Theme in light mode and Theme in dark mode: the editor uses one theme while
  the app is light and another while it's dark, the way VS Code and Zed pair
  them. Match app follows the app's own colors. Paper, a warm off-white, and
  One Light are light themes. Linear, GitHub Dark, Dracula, Nord, Tokyo Night,
  Rosé Pine, Catppuccin and One Dark are dark. A theme saved by an older
  version is used for both modes.
- Editor colors: change any color of the theme picked for light or dark mode,
  with a live preview in LaTeX, Typst and Markdown. Editor covers the
  background, text, line numbers and selection. Syntax covers commands,
  preamble and imports, headings, formatting, environments, citations and
  references, math, values and strings, names and keys, links, brackets and
  symbols, and comments. A role means the same thing in every language, so
  the heading color applies to `\section`, a Typst `=` heading and a Markdown
  `#` heading alike. Colors are kept per theme, and Match app keeps one set
  for light mode and one for dark. Each swatch shows the theme's own color
  until you pick yours, and Use theme colors puts them all back. Exporting a
  theme from Appearance > App also saves the editor themes and colors, and
  importing one applies them.

  The roles live in `packages/editor/src/color-roles.ts`, and
  `syntax-colors.ts` maps each language's highlight tags onto them. Every
  color resolves as `var(--cm-user-*, var(--cm-theme-*, palette))`: your
  color, then the theme's own value for that role, then the theme's palette.
  Changing a color only sets a variable on the root element, so open editors
  never reconfigure. Source-mode LaTeX uses the legacy `stex` tokenizer,
  which tags every command the same way; `latex-stream.ts` wraps it and
  splits commands and their arguments into roles, which adds about 1 ms to a
  full parse of a 9,000-line document.
- Editor font size and editor font. The size list runs from 11
  to 24 pixels, and Custom takes any size from 6 to 100, the same range as VS
  Code. The font list holds every font installed on the computer, monospaced
  ones first, each drawn in its own font. A typed name works even when the list doesn't show it, and a
  saved name that isn't installed gets a note under the setting. Rust lists
  the fonts with `fontdb`, the same way Typst finds system fonts. It leaves
  out symbol and icon fonts such as Webdings and Wingdings, and it counts a
  font as monospaced when its letters all have the same width, even if the
  font file doesn't say so (Monaco and Courier don't).
- Right-to-left font: a second font for Arabic, Persian, Kurdish, Urdu, Hebrew
  and other right-to-left letters, with their vowel signs, punctuation and
  digits. It applies even when the editor font has those letters too. Latin
  text, commands, digits such as 12 and brackets keep the editor font, and a
  letter the chosen font lacks falls back to it. The list shows the installed
  fonts that have such letters and names the scripts each one draws. Search to
  see the rest, or type any name. A font without these letters gets a note under
  the setting. It works in every file type, in Code and Visual view and in
  diffs.
- Tab size: 2, 4 or 8 spaces. It sets the indent unit and the width a
  literal tab renders at.
- Letter spacing: normal, +0.5, +1 or +1.5 pixels, or custom from 0 to 4
  pixels. It adds the same space between every pair of characters, so the
  cursor also gets more room. How close the cursor sits to a letter otherwise
  depends on the font. Scripts whose letters join, such as Arabic, are left as
  they are, because the space would pull their words apart.
- Line height: compact (1.4), normal (1.7), wide (2.0) or custom, which takes
  any value from 1 to 3 with up to two decimals. The arrow keys move it by
  0.05. The first time you pick custom it starts from the preset you had.
- Cursor width: 1, 2 or 3 pixels.
- Cursor color: one color for light editor themes and one for dark ones, so
  a cursor picked for a white page doesn't vanish on a dark one. Each swatch
  shows the theme's color until you pick your own, and Use theme colors goes
  back to both. The color also applies to the Vim block cursor and to the
  Markdown Visual editor's caret.
- Wrap long lines: on by default. Turn it off and the editor scrolls
  sideways instead.
- Auto-complete, auto-close brackets, auto-close math, brace subscripts and
  superscripts, keep operators in subscripts and superscripts (off by
  default), auto-close environments, inline suggestion, non-blinking cursor
  and sticky scroll.
- Current block rail, Changed-line marks, Indentation guides, Bracket pair
  colorization and Minimap. All five are off by default and change the open
  editors right away. See
  [The current block and changed lines](#the-current-block-and-changed-lines) and
  [Guides, bracket colors and the minimap](#guides-bracket-colors-and-the-minimap).
  Their code in `packages/editor` loads only once one of them is on.
  `src/lib/opened-text.ts` keeps the text the change marks compare with.
- Tab out of brackets and math, Tab and Enter in matrices, and Grow brackets
  around tall math. See [Moving through math](#moving-through-math).
- LaTeX: Format on save, Align columns, Formatter indent, Break long lines and
  Formatter line width. Format document (Shift-Alt-F) tidies LaTeX and BibTeX
  files with `tex-fmt`. Oleafly applies only the changes in spaces and line breaks,
  and refuses a result that would change anything else. Verbatim text and
  comments keep their form.
- Typst: Format on save, Formatter line width, Formatter indent, Parameter
  name hints and Typst lint checks.

## Engineering boundaries

- `packages/editor/` contains parser, proofing, highlighting, and editor-port
  logic that can run without Tauri or application stores.
- `src/store/project-index.ts` owns project-wide indexing and invalidation.
- `src/lib/analysis/` coordinates language-service requests and stale-result
  rejection.
- `src-tauri/src/document_engine.rs` publishes the active engine descriptor.
- `src/contributions/` registers commands and editor-facing tools.

## Correctness and performance contract

The contract requires all acceptance criteria for all nine features. Results
are rejected when they belong to an older project revision. Performance gates
are measured separately from cross-platform functional gates and use the fixed
reference methodology recorded in the test fixture.
