# E2E coverage matrix

Every interactive surface, mapped to the spec that exercises it. Status:
**✓** covered · **🔑** opt-in (env-gated: credentials/network) · **✋ manual**
(native OS dialogs, OS drag-drop, nondeterministic AI output - not
automatable by design) · **—** not yet covered (listed at the bottom).

Editor evidence levels are intentionally separate:
**A** activates the production control and verifies its UI/source effect;
**C** performs a real engine compile; **R** inspects the resulting PDF through
real pdf.js text items/coordinates/font identities, annotations, outline, or
operator-list names. A source assertion alone is never labeled Render.

## Library & projects
| Surface | Interactions | Spec |
| --- | --- | --- |
| Library | welcome state, book grid | 01, 21 |
| Template gallery | open/close, cards, search rail, name+color step, create | 01, 02 |
| Custom templates | import a ZIP as a template, two independent projects from it, save an open project as a template from Export, import a gallery link through the signed-in account | 110 |
| Every bundled template | create + compile with zero errors (all 19, incl. modern-resume's font-pack download) | 30 |
| Export menu per document kind | beamer offers pptx (not epub), book offers epub (not pptx), plain doc offers neither, image project offers PNG and hides doc formats | 30 |
| Book | open project, favorite toggle (hover-revealed) | 02, 21 |
| Bookmark-only filter | header toggle filters the grid, empty-state hint | 21 |
| Hover PDF preview | slides in for compiled projects, disabled via the appearance setting | 21 |
| Auto-compile on open | split/pdf layouts render the PDF without pressing compile | 02 |
| Book context menu | fork (unique name), delete (scoped confirm override) | 21 |
| Project metadata dialogs | details and export history open/close without leaving a blocking layer | 21 |
| Advanced project filters | abandoned select interaction keeps the popover open; metadata filters update the shelf | 21 |
| Project rename (toolbar inline) | edit, save, revert | 22 |
| Back to library / reopen | project-close dirty-buffer flush survives reopen | 22, 50 |
| Workspaces and folders | drag one project onto another to make and name a folder, project files unchanged on disk, arrangement kept after a reload, open a project from its folder, Back to that folder and Home to the top, make and open a folder from Cmd+K, rename it with F2, no workspace commands inside a project, export the workspace as a zip and import it back with the same folder and files, remove the folder and keep its projects, Settings > Appearance > Folders | 161 |
| Direct project switch | dirty editor buffer is flushed before the target project loads | 50 |
| Change book color / open via Enter | | — (low risk; color is cosmetic) |

## Opened folders

Each test makes its own folders in the OS temp folder, outside the repo. Every
open goes through `debug_inject_open_request`, so the app's real path checks
run. Before opening a folder, the test records the relative path, size,
modification time, mode and content hash of every entry in it, and it compares
them again at the end. When a test changes a file on purpose, it lists the
paths it expects to change. Trust prompts are answered through
`debug_answer_next_confirmation`, which only e2e builds accept.

| Surface | Interactions | Spec |
| --- | --- | --- |
| Folder with a root `main.tex` | opens straight into the editor on `main.tex`, marked as main in the file tree, compiles, shows the PDF; the folder is unchanged and has no `.oleafly`, `.git`, `project.json` or build files, before and after closing | 102 |
| Folder that holds too much | the temp folder itself and the home folder are refused from the library with "Choose a subfolder" and nothing is added; with a project open the same refusal is a toast with the same action and the project stays open | 102 |
| One nested main | `paper/main.tex` opens by itself, and its `\input{sections/intro}` resolves from `paper/` in the compiled PDF | 103 |
| Long main path | a main file with a long name in a subfolder opens and compiles, and the page can't scroll sideways | 103 |
| Several possible mains | the picker lists both documents with the best match selected; choosing the other row opens and compiles it, and reopening after a renderer reload goes straight to the chosen file | 103 |
| Folder with no document | "No main document yet" shows, compile is blocked and nothing is compiled; a file added from outside the app appears in the tree, Set as main document unblocks compile and the PDF shows its text | 103 |
| Typst and Markdown folders | a Typst-only folder opens with the Typst engine and a Markdown folder opens `paper.md` (not the readme) with the Markdown engine; both compile | 104 |
| `% !TeX root` in an opened folder | with `main.tex` chosen in the picker, opening `appendix/part.tex` compiles the root it declares, and the stored main stays `main.tex` | 104 |
| Git repository in an untrusted folder | the trust banner and the Source Control reason show, no Source Control actions exist and the repository is untouched; after Trust this folder, Source Control lists the fixture commit, and `.git/config`, `HEAD` and the branch ref are unchanged | 105 |
| Trusted plain folder | Source Control says it is not initialized, and no `.git` appears after opening and compiling | 105 |
| Opening a folder with an unsaved edit | the buffer is dirty when the request arrives, the edit is on disk after the switch with no leftover temporary files, and reopening shows it | 106 |
| Another program rewrites the file right after each save | the editor shows the rewritten text every time, and the banner that asks which version to keep never appears | 106 |
| Folder deleted while open | the unavailable banner offers Locate and Save a copy; the library card says Folder missing and opening it offers Locate, with the folder path shown as a badge | 106 |
| Folder card and Location filter | the card says external where a library project says document and shows when its files last changed, with no path or main file on it; the Location filter in Advanced filters shows only External projects or only In Oleafly projects, the two add up to All projects, and Reset brings every project back | 107 |
| Remove from Oleafly | the confirmation says the files stay, the card goes away and the folder is unchanged; reopening the folder brings its chat back and shows it untrusted again | 107 |
| Folder renamed while closed | reopening the renamed folder keeps the same project id, main file and chat; the project and its card show the new folder name | 107 |
| Forwarding a second launch to the running app | single instance is off in e2e builds | Rust `open_request` and `single_instance` tests, manual matrix |

## Editor
| Surface | Interactions | Spec |
| --- | --- | --- |
| CodeMirror | typing (anchored, real input), content round-trip across files | 03, 08 |
| Toolbar (legacy smoke) | bold on selection, undo/redo, insert figure/table, add-citation dialog; source/UI assertions only | 16 |
| Toolbar inventory activation | italic, underline, inline code, link, cross-reference, footnote, blockquote, align, equation, fraction, all 6 heading levels, both list kinds, symbol search/insertion, word count, find; source/UI assertions only | 33 |
| Toolbar compiled/rendered semantics | class-valid book Part/Chapter; article Section/Subsection/Subsubsection/Paragraph; bold/italic/underline/code; URL annotation; resolved ref; footnote; quote; undo/redo absence/presence; deterministic citation + `.bib` + bibliography; real PNG figure; toolbar-generated 2×2 table structure/captions/cells/geometry; lists; align/equation/fraction; representative symbol from every category plus every inventory macro compiled | 51 |
| Toolbar workflow semantics | exact word-count mutation; complete Find/Replace filters, navigation, selection, disclosure, close and preserve-case actions; definition/references + committed rename + resolved compile; WYSIWYG toolbar/keyboard history; every Visual formatting branch (native headings from Part to Paragraph, figure via the dialog placeholder, fraction as inline math) serialized and compiled | 52 |
| Mixed-direction lines | Latin and Persian command names, arguments, table cells, a command that wraps, caret steps, Home and End, selection, typing and the right-to-left font, in a browser harness | 159 |
| Visual editor native nodes | inline and display math render KaTeX and commit edits; part, chapter and subparagraph headings; footnote editor; theorem title; `\textcolor` computed colour; pasted HTML becomes `\textbf`, `itemize` and `tabular` | 88 |
| Visual figure dialog and image paste | the dialog inserts a real PNG with width, caption and label, the source is canonical and the compiled PDF shows the caption; a pasted PNG lands in the project tree; the source editor paste inserts the snippet | 88 |
| Visual table toolbar | size-picker table, toolbar adds a row and a column, booktabs rules, caption and label; the tabular compiles and renders its caption | 88 |
| Toolbar code intelligence (legacy smoke) | go to definition, find references, rename dialog cancel | 33 |
| Toolbar overflow | ResizeObserver-driven overflow moves controls into the More menu and keeps them available | 47 |
| Toolbar image transcription | real toolbar invokes its hidden input in both Code and Visual views; valid synthetic PNG (native-picker seam) -> local mock vision model -> production transcription -> compile/render | 41 |
| Toolbar view switch | LaTeX and Markdown Code/Visual round-trip; supported LaTeX WYSIWYG formatting compiles/renders in 52 | 49, 52 |
| Toolbar SyncTeX | source-only view -> Go to PDF -> split view and PDF location | 47 |
| File types | project.json/.txt open with no LaTeX toolbar; .ttf/.otf/.woff open a binary notice (was: silent failure, fixed) | 33 |
| Code folding | fold gutter collapses and restores a region | 34 |
| Structure aids (browser harness, Chromium and WebKit) | a BibTeX entry in `filecontents` and a brace group fold from the arrow and the keyboard; the entry type, key and field name have their own colors; the rail line spans the block and its parent, names it on hover, jumps on a click and fades for a block with no end; marks for added, changed and deleted lines come and go with undo; each aid turns on and off by itself and the text goes back to where it was; the minimap scrolls on a click and a drag and hides in a narrow pane; Enter in a dialog box opened from the text types nothing into it | 162 |
| Visual aid switches | changed-line marks, indentation guides, bracket colors, the minimap and the current block rail appear and go from Settings with no reload | 65 |
| Semantic delimiter pairing | `\left`, `\bigl`, `\Biggl` and the symmetric `\big` families close their glyph as the user types, including the escaped `\{` and `\|` and a spaced `\left (`; `\middle`/`\bigm` separators, closing size commands and a symmetric `\big|` stay unpaired; a size command typed against a word or a `\frac` stays open; Backspace clears an empty pair; a selection is wrapped and several carets pair at once; the paired output compiles | 87 |
| Closer overtyping | typing the closing glyph steps over the closer the editor wrote, an inner `(a+b)` keeps its own closer, a closer spelled out in full (`\right)`, `\right\}`, `\bigr)`, `\big)`) or as its escaped glyph (`\}`, `\|`) is consumed instead of duplicated, and a closer the user typed themselves is never stepped over | 87 |
| Delimiter completion | the dropdown offers the named families, Enter inserts both halves and tracks the closer so it can be spelled or stepped over, accepting the matching closer consumes the pending one, an open size command scopes the list (`\left\`, `\middle\`, `\right\`) without doubling the prefix, an accepted brace delimiter keeps its backslash, and a standalone `\langle` pair clears on Backspace | 87 |
| BibTeX entry editing | `@art` in a `.bib` file offers the entry types; accepting `@article` writes the skeleton with a line per required field and the caret in the key | 89 |
| BibTeX entry checks | an entry missing `year` marks its key and the message names the field; `%%novalidate` at the top clears it | 89 |
| Bibliography style completion | `\bibliographystyle{pla` offers `plain` and `plainnat`, and accepting writes `plain` | 89 |
| Syntax check escape hatch | an unclosed `\begin{itemize}` is marked, `%novalidate` clears the whole file, and a `%begin novalidate` region hides only its own errors; both assertions wait for the project index to catch up with the editor text, so the project-intelligence findings are checked too | 89 |
| Editor keybinding modes | Default/Vim/Emacs select; Emacs adds its scroller class and `Ctrl-A` moves to line start; Vim shows its status line; Default shows neither | 65 |
| Editor layout preferences | tab size 2 indents two spaces and reports `state.tabSize`; wrap off drops the wrapping class and back on restores it; compact versus wide changes the computed `.cm-line` height | 65 |
| Editor command keys | `Ctrl-U` uppercases a selection, `Mod-Shift-D` duplicates a line, `Mod-D` deletes one, `Ctrl-Alt-Down` adds a cursor, `Mod-Shift-L` opens the go-to-line dialog | 65 |
| Editor key remapping | Settings > Shortcuts > Editor records `Mod-Shift-K` for delete line and the editor obeys without a reload | 65 |
| Keyboard profiles (browser harness, Chromium and WebKit) | TeXstudio's and Texmaker's keys write what those editors write on Windows, Linux and macOS key sets; a profile keeps its changes, resets, saves, renames, deletes, exports, imports and reads VS Code's keybindings; a taken key can be moved | 160 |
| Shortcut reference versus comment toggle | `Mod-/` in the editor comments the line and leaves the reference closed | 65 |
| Spell-check language per project | a project pinned to French flags a French typo while the app setting stays English, a second project still flags English, and the override survives reopening | 91 |
| Dictionary download | picking Spanish in Settings downloads and verifies the pack, then `hola` is accepted and `holaa` is flagged with a suggestion | 🔑 91 |
| Environment argument shapes | `alignat` and `tabularx` complete with the arguments their `\begin` needs | 87 |
| Editor tabs | close button removes the tab, main.tex stays active | 34 |
| Context menu | every LaTeX Format/Insert action through its submenu, including the nested Heading and List submenus; Ask AI widget; SyncTeX; definition/references/rename activation; every Typst/Markdown profile action; equation export through Import and export | 53 (activation/navigation), 16 (legacy smoke), 75 (equation export) |
| File tabs | created by file switching | 08 |
| File tree | root + nested row new file/folder, open/switch, file/folder rename, recursive copy/delete, active-file fallback, set-main marker, backend/reopen persistence | 08, 54 |
| Outline | section listed | 08 |
| Spellcheck/dictionary | squiggle -> hover tooltip -> ignore -> settings chip -> un-ignore -> squiggle returns | 14 |
| Code intel: go-to-definition, find-references, rename dialog | context menu + Shift+F12, real index over a seeded label/ref pair | 23 |
| Book-scale editor stability | realistic 6,200-line, 450–500k-character LaTeX book with 99% distinct nonempty lines, 16+ chapters, 70+ sections, ten formula families, theorems, proofs, tables, lists, quotes, footnotes, citations and cross-references; a real Tectonic compile produces the multi-page PDF while Source Tree, split editor, PDF preview, project intelligence, Harper, Hunspell and inline math remain mounted. The test performs repeated long-distance scrolling plus 252 measured navigation, character-typing, multiline-paste, delete, undo and redo actions, enforces per-action and aggregate p95 ceilings, restores the source byte-for-byte, and permits zero blank frames, line/gutter drift, missing surfaces or document-scroll leaks. Slow `\tex` typing also keeps caret/scroll position stable and opens completion. | 58 |
| Go to line in a long book | jumps across the 6,200-line book at four editor widths in a real browser land each target within two rows of the middle, keep every line number beside its line, and never hit CodeMirror's measure-loop limit | 92, `controller.test.ts` |
| Unified editor intelligence | one real multi-file project proves Source/Visual structure, resolved references, resolved citations, LaTeX completion, citation completion, grammar, spelling, live inline math and the integrated PDF controls all agree on the same project revision | 58 |
| File tree row actions | real `More actions for …` three-dot controls activate rename, copy, set-main, delete, and nested create/import actions | 26, 54 |
| File tree delete confirmation | Delete asks in the app's own dialog with `window.confirm` left as the dialog plugin installs it; Cancel keeps the file, Delete removes it, and a second question where the folder has no trash is answered too | 26 |
| File tree collision handling | rename/move conflict, Cancel, Keep both, Replace, content preservation | 26 |
| File tree drag-and-drop | move into folder and collision-safe Keep both flow | 26 |
| File/folder import | real header + row import actions; DEV-only picker-result seam supplies exact external paths; root files, row files, recursive folders, binary/text byte equality, exact nested destination, reopen persistence | 54 |
| File mutation failure/race invariants | delete keeps unrelated autosave live, restores dirty state on failure, respects a live tab/project switch; repeated/concurrent copies publish complete uniquely named entries; deep-copy failure cleans staging; multi-source import preflights all inputs and rolls back an injected mid-publish failure | `files.engine-transition.test.ts`, Rust `project::tests` |
| Inline AI (Cmd+L) | provider-gated | ✋ [ai] |

### Editor action evidence

| Action group | Evidence | Spec | Notes |
| --- | --- | --- | --- |
| Undo / redo | A + C + R | 51, 52 | Code view checks PDF absence → presence across separate compiles; Visual view checks toolbar Undo/Redo and Ctrl/Cmd-Z/Shift-Z through serialized source and fresh PDF compiles. Loaded files and file switches reset Visual history in component tests. |
| Part / Chapter | A + C + R | 51 | Fresh `book` fixture; PDF text and outline entries. |
| Section / Subsection / Subsubsection / Paragraph | A + C + R | 51 | Fresh `article` fixture; rendered text and applicable outline hierarchy. |
| Bold / italic / inline code | A + C + R | 51 | Rendered text items must use font identities distinct from regular text. |
| Underline | A + C + R | 51 | Isolated clean baseline versus underlined compile: the text geometry stays stable while constructed-path rule operators increase. |
| Link | A + C + R | 51 | Exact external URL appears in a real PDF link annotation. |
| Cross-reference | A + C + R | 51 | Rendered reference is resolved and has an internal-link destination. |
| Footnote / blockquote | A + C + R | 51 | Text coordinates prove smaller footnote text and quote indentation. |
| Citation | A + C + R | 51 | Toolbar dialog is activated; deterministic BibTeX bypasses network lookup but calls production `addCitation`, verifies persisted `.bib`, then renders citation/bibliography. |
| Figure / table | A + C + R | 51 | Real PNG paint operator; toolbar-generated `tabular{ll}` structure is preserved, populated, compiled, and verified through caption/cell text plus two-row/two-column coordinates. Unit coverage exhausts all 80 table-size generator outputs and picker boundaries. |
| Bulleted / numbered list | A + C + R | 51 | Both production list controls and rendered item text. |
| Align / equation / fraction | A + C + R | 51 | Production controls wrap/insert valid math and rendered operands are asserted. |
| Greek / Arrows / Operators / Relations / Misc symbols | A + C + R | 51 | One real picker value per category; source macros and extracted PDF glyphs. |
| Every symbol inventory item | C (+ exhaustive insertion unit) | 51, `SymbolPicker.test.tsx` | Every production inventory value passes through the production insertion function in unit coverage; one generated document compiles every macro and preserves a deterministic marker for each. Glyph-level Render evidence remains the representative category row above. |
| Image to LaTeX | A + C + R | 41 | Both Code and Visual toolbar/input paths are activated. Native picker chrome is the only synthetic seam; production AI insertion, source, compile, and rendered tokens are real. |
| Word count | A | 52 | Exact words/characters/lines before and after a source mutation; no PDF claim. |
| Find / Replace | A | 52 | Next/previous, replace-next/all, case, whole-word, regex/invalid-regex, select-all exact ranges, preserve-case, disclosure, close button/Escape, live status and keyboard-visible focus are asserted; no PDF claim. |
| Code intelligence | A + C + R | 52 | Definition/references and committed rename; both label/ref mutate and the recompiled PDF remains resolved. |
| WYSIWYG native formatting | A + C + R | 52 | Bold, italic, code, Section/Subsection/Subsubsection, both list kinds, and blockquote use toolbar controls, serialize to LaTeX, then render with outline/font/coordinate evidence. |
| WYSIWYG toolbar actions | A + C + R | 52 | Part/Chapter/Paragraph as native headings; underline, link, ref, footnote, citation, figure (dialog placeholder), table, align, equation, fraction and symbol controls serialize and compile together; word-count UI is activated. Source-only Find/code-intelligence/SyncTeX controls are hidden in Visual view and unit-asserted. |
| Visual editor native nodes | A | 88 | Math, headings, footnote, theorem, colour and HTML paste verified through the serialized source and computed styles. |
| Visual figure dialog and image paste | A + C + R | 88 | Dialog insert of a real PNG compiles and the caption appears in the PDF; pasted PNG appears in the tree; source-mode paste inserts the snippet. |
| Visual table toolbar | A + C + R | 88 | Toolbar-edited table compiles and its caption renders. |
| Go to PDF (SyncTeX) | A | 47, 53 | Verifies source-only → split view and a PDF location highlight; it does not mutate document content. |
| LaTeX context-menu insertions | A | 53 | Every Format and Insert submenu action plus all six heading and both list actions nested under Insert; semantic compile assertions are shared with 51. |
| Typst / Markdown context menus | A | 53 | Every profile-appropriate Format and Insert action (Markdown table and equation included) and Ask AI widget activation; source effects only. |

## Compile & preview
| Surface | Interactions | Spec |
| --- | --- | --- |
| Compile | button + Cmd+Enter, zero-error status chip, PDF renders | 02, 10 |
| Error loop | break -> error status -> fix -> recover | 11 |
| Logs tab | real log shown; exact clipboard payload; animated scroll reaches exact top/bottom boundaries | 11, 17 |
| Preview toolbar (full inventory) | single/two-page layouts, previous/next, valid + empty/non-numeric/zero/out-of-range page input, zoom in/out, all 7 presets, fit width/height, invert/restore, logs/PDF toggle, save actions | 17 |
| Empty preview | real Recompile control invokes the compile handler | `PreviewPane.test.tsx` |
| Preview window controls | native detached-window creation plus browser component harness for single/two-page, previous/input/next bounds, zoom +/−, invert, PDF dark mode matching the app theme and shared between windows, and layout state | 17, 56 |
| PDF dark mode figures | the production viewer keeps an included vector figure, 40 separate photos and a full-bleed photo in their own colors in Chromium and WebKit, by layer position and screenshot pixels, while a scanned page and a figure drawn at half opacity follow the dark page | 150, `pdfFigureLayer.test.ts`, `pdfFigureLayer.integration.test.ts` |
| Preview recovery/races | detached A→B retarget clears A immediately, rejects late A completion, and fails closed when B has no PDF; spread navigation advances by two; a new compiled byte payload resets a crashed scoped preview boundary | `PreviewWindow.test.tsx`, `ErrorBoundary.test.tsx` |
| Save PDF/image into project | in-app dialog; exact requested nested relative path; PDF bytes equal compiled output and `%PDF-`; PNG signature/dimensions/nonblank pixels; invalid path surfaces standard failure UX | 17 |
| Sync PDF on compiles | a new project starts off and can turn it on for itself; with the default on, the next project writes `Title.pdf` after its first compile, with the same bytes as the compiled PDF; Turn on for all and Turn off for all ask first, then every project agrees | 17 |
| Synced PDF and checkpoints | with the default on, compiling a new project again without edits adds no version; recompiling a restored version refreshes the PDF in the project, adds no version and keeps the restored one current | 66 |
| SyncTeX forward (Cmd+Shift+J) | highlight appears on PDF | 10 |
| SyncTeX inverse (Cmd-click PDF) | Cmd-click via text-layer coordinates lands the caret on the word | 24 |
| Stale and exact-reversion SyncTeX | stale forward mapping and nearest unchanged-anchor inverse mapping remain productive without recompiling; restoring the exact compiled source clears the stale state without changing the output revision | 58 |
| Typst sync in a shared project | 🔑 a click on a word from an included file opens that file with the word selected; after the preview server stops, a click lands within 20 s while the peer types; Show in PDF highlights the cursor's word | 109 |
| Export menu | opens, all formats listed per doc type | 22, 30 |
| Export artifacts | real production menu actions with DEV-only one-shot save destination: ZIP entries/assets/internal exclusions; PDF signature/text marker; DOCX OOXML marker; standalone embedded-resource HTML; Markdown/TXT semantics; Beamer PPTX slide marker; book EPUB stored mimetype/package/TOC/content; vector PDF and nonblank PNG; SVG explicitly absent | 55 |
| Converter downloads | real `.tex`, `.zip`, and extracted-figure buttons; exact source/ZIP equality, ZIP assets, PNG signature/dimensions/byte equality | 40 |
| Converter request/project transactions | close/newer-PDF invalidation prevents stale extraction success or failure from replacing the current conversion; project creation is one staged backend publication rather than piecemeal frontend writes | `import.test.ts`, Rust staged-project command |
| DOCX import | managed pinned Pandoc is installed on demand; real DOCX converts into an editable project without a conditional skip | 40 |

## Diagram composer
| Surface | Interactions | Spec |
| --- | --- | --- |
| Open/close, starter compile -> preview | 06 |
| Palette place shape, node select -> inspector, canvas theme, minimap | 19 |
| Canvas zoom in/out + fit view (viewport transform) | 19 |
| Code tab + TikZ snippets | 19 |
| Insert as code -> document + figures/*.tikz | 19 |
| Insert as image, save-as-project, load-existing, Fix with AI | | — image variant / 🔑 [ai] |

## Oleafly Tools

| Surface | Interactions | Spec |
| --- | --- | --- |
| Tools catalog | all 22 converter cards, all 9 citation and bibliography cards, themed arXiv marks, search, direct command-palette launch | 45, 86 |
| Ad hoc converters | built-in text examples, file/archive/PDF/spreadsheet inputs, local vision path, syntax-highlighted output, copy/save/project actions | 86 |
| Mermaid image fallback | diagrams that TikZ can't express export as a PNG in a real browser, inline HTML and entity codes in labels print as formatted text, long journey tasks wrap, a source at the 50,000-character limit still exports | 90, `mermaid-export.test.ts` |
| Citation generator | structured local example, eight offline styles, formatted reference, in-text citation, BibTeX validation and export | 86, `ReferenceToolView.test.tsx`, `reference-tools.test.ts` |
| Bibliography generator | structured entry builder, batch BibTeX editor, sorting, validation, style selection and `.bib` export | 86, `ReferenceToolView.test.tsx` |
| Citation style comparison | APA, MLA, Chicago, IEEE, Harvard, Vancouver, AMA and ACS rendered from the same local record | 86, `reference-tools.test.ts` |
| DOI, arXiv, ISBN and PMID tools | identifier validation, stale-result rejection, offline error recovery, editable metadata and shared hardened lookup commands | `ReferenceToolView.test.tsx`, `citation.test.ts`, Rust `citation::tests` |
| URL to BibTeX | DOI/arXiv/PubMed recognition and a safe, editable local webpage fallback without arbitrary URL fetching | 86, `reference-tools.test.ts` |
| Two-pane tool layout | pointer and keyboard-accessible resizer, persisted desktop sizes, responsive stacked layout | 86, `ToolWorkspace.test.tsx` |
| Image projects (kind=image) | tailored rail/toolbar, figure compile, save-image control | 25 |
| Color pickers (fill/border/background) | | ✋ [native] |

## Rail, commands, settings
| Surface | Interactions | Spec |
| --- | --- | --- |
| Rail tabs + panels (files/search/git/preflight/refs/ai) | visibility, panel render, collapsed-sidebar recovery | 05 |
| Agentic AI (no live model) | settings tools + PDF capture toggle, plan checklist, sticky memory, handoff hook, MCP activity rail | 36 |
| Assistant with a scripted model | streamed reply, tool calls, a write that lands on disk, Stop, a custom provider; a small model that repeats the same step is stopped; compile errors sent in Plan mode get a plan, then the fix after approval | 67 |
| Command palette | open, full command inventory, run (theme), filter | 04, 07 |
| Omnibar | open, keyword commands, /docs, /projects search | 04, 09 |
| Actions | the menu opens with F9 and runs the match; a restricted folder runs nothing; the commands with the answer filled in are shown first and only then remembered; a failed step stops the run, shows a toast and opens the output | 160 |
| Actions and text | a program's output replaces the selection; the command palette opens the action log and a run's output | 160 |
| Actions with other editors' tools (makeglossaries, xindy, BibTeX8, latexdiff, latexpand, TeXcount, ChkTeX, latexindent) | needs a full TeX installation | ✋ manual |
| Shortcuts | Cmd+K, Cmd+Shift+F, Cmd+Enter, Cmd+Shift+J, Cmd+/ | 04, 09, 10 |
| Hotkeys reference | open + search filter | 10, 18 |
| Word count / History / About modals | open/close | 18 |
| Settings modal | all sections render, toggle effect (compile label), persistence across restart (vim) | 07 |
| Interface language | boots in Simplified Chinese and switches live both ways; every shipped language switches from the picker, sets `html[lang]` and renders its own settings copy | 97, 98 |
| Appearance matrix | EVERY option: editor/app font sizes, app/editor/right-to-left fonts, accent colors, open-projects-in (all 3 layouts), show-file-tree-on-open | 32 |
| General matrix | offline mode (real --only-cached compile), shortcuts row, reset-to-defaults round-trip | 32 |
| Rail chrome | theme toggle, sidebar collapse/restore, editor/preview resize handle | 34 |
| Settings dictionary section | chip remove round-trip | 14 |
| Fonts (Offline & Downloads) | download -> installed -> remove (hermetic assets dir) | 15 |
| TinyTeX engine install | | 🔑 [net, ~100MB] |
| Editor font size select | every option restyles CodeMirror live, restores | 32 |
| Terminal appearance | font size and color theme apply to the open terminal (size, theme and background), then restore | 72 |
| Dark-mode toggle in settings | flips the real theme | 32 |
| Reset to defaults, app-font/accent selects | | — (cosmetic) |

## Git & Git hosting
| Surface | Interactions | Spec |
| --- | --- | --- |
| No account | local Git works, Publish stays offered | 12 |
| Stage / diff / commit | `E2E_GITHUB_TOKEN` adds a GitHub account with a token in Settings › Integrations › Git, then full flow | 12 🔑 |
| Publish (GitHub account) | creates a real repo, pushes, verifies main.tex on the remote over the API, deletes the repo (delete_repo scope) and unlinks | 12 🔑 (`E2E_GIT_PUSH=1`) |
| History restore | two real commits, restore back (edit vanishes), roll forward (edit returns), restored doc recompiles clean | 29 🔑 |
| Device-flow connect, pull, discard | | 🔑 (same gate; extend 12 as needed) |
| History modal | opens from the palette | 18 |

## Preflight & AI
| Surface | Interactions | Spec |
| --- | --- | --- |
| Preflight tab visibility (tex vs image project) | 05 |
| Per-category independent Run | each lens runs alone; compiled resume reader text reaches ATS parsing and accessibility findings | 13 |
| ATS project-section aliases | a real compiled `GitHub Projects` heading is detected in reader text, store report, and accessible UI status; canonical matcher unit coverage includes singular/plural, 19 prefixes, Unicode/PDF run normalization, punctuation, and prose false positives | 13, `resume-sections.test.ts` |
| Reader view, prep-export apply, tagged compile | | — / 🔑 [engine] |
| AI keyless onboarding (connect buttons -> settings AI) | 20 |
| Saved AI instructions | a saved instruction picked under Ask AI reaches the mock model with the Custom instructions and without the text after the selection, the reply goes in without its code fence, and it counts one use; an instruction typed in the inline AI box is saved, picked and sent on its own | 150 |
| AI provider connect (settings UI), real conversation, real tool call | `E2E_AI_TOKEN` | 28 🔑 |
| AI model selection (GLM-4.6) persists in settings | `E2E_AI_TOKEN` | 28 🔑 |
| AI figure generation (figure mode -> preview_figure -> approve -> insert_figure lands TikZ) | `E2E_AI_TOKEN` | 31 🔑 |
| Chat sessions | new chat clears, history restores the conversation | 35 🔑 |
| Copy message button | hover control copies a bubble, flashes confirmation | 35 🔑 |
| Live reasoning blocks | interleaved thought cards with durations | ✋ [ai] nondeterministic (model may answer without thinking) |
| Custom instructions | saved in settings, verifiably steer a real reply | 35 🔑 |
| References rail panel | empty-state guidance (populated flow in 23) | 35 |
| Destructive tool approvals | Approve clicked live in 31; a Reject path test | — |

## Known manual-only checks
OS drag-and-drop from outside the app; native picker chrome itself; native color
pickers; attaching automation to the secondary Tauri WebView; auto-updater; AI
conversations end-to-end. Picker-trigger actions and resulting files are covered
through a DEV-only one-shot path-result seam (40, 54, 55). Secondary-preview
creation is covered natively and the production component/handlers are covered
in the browser harness (17, 56). The remaining OS chrome is exercised by release
smoke-testing.

## Packaged-mode lanes (macOS CI)

The macOS CI shards run against a packaged `tauri build --debug --features
e2e-testing` binary (built once per run with VITE_E2E_HOOKS=1 and downloaded
by every shard) instead of `tauri dev`. Coverage is identical with four
deliberate exceptions: 24-pdf-selection-browser, 56-preview-window-browser,
150-pdf-dark-figures-browser and 151-pdf-marks-browser load TSX fixtures through the Vite dev server, so
packaged runs skip them —
their subject is Playwright's own Chromium/WebKit, which the Windows dev-mode
lane still exercises on every push. It is the only dev-mode lane left now that
Linux runs packaged too, so packaging Windows would end that coverage and has
to replace it first. localStorage seeding happens
before boot instead of via dev-server reloads. OLEAFLY_E2E_BOOT_LOCALSTORAGE
applies on every page load. OLEAFLY_E2E_LAUNCH_LOCALSTORAGE applies once per
launch, so a preference a spec changes survives an in-app reload. Dev-server
module imports resolve through src/lib/e2e-import-registry.ts.

The Linux shards also run with `WEBKIT_DISABLE_COMPOSITING_MODE=1`, because
WebKitGTK hangs on the software GL xvfb provides, so no real-app spec sees what
its compositor does. The `webkitgtk-compositing` job covers that for the PDF
preview: `scripts/webkitgtk-check.py` opens `pdf-marks-harness` and
`webkitgtk-canvas-harness` in a WebKitGTK window with compositing on and reads
the screen. It fails when a highlight or a dark page hides its text, when the
lines of one highlight differ in color, or when a page canvas loses its place
after a figure.

One platform exception: 62-large-document-interaction is skipped on Linux.
Opening its project always compiles it, and on the two-core CI runner that
compile is requested, takes the lock, and never returns — every other compile
in the same job finished inside 1.2 s. A compile that never completes starves
the webview past the bridge's hard 30 s eval cap, so the failures look like
timeouts in unrelated probes. Whether the desktop bounds a compile at all, the
way the CLI does, is an open product question tracked separately. macOS and
Windows still run every scenario in that file, so the coverage is not lost.
