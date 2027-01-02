# Changelog

All notable changes to Oleafly are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Send every open PDF annotation in a section to the assistant at once. Each section in the Annotations list has a send button that shows how many will go, subsections included, and a box that ticks or unticks them all. (#620)
- In shared projects, your co-authors now get the assistant's changes as suggestions, and can accept or reject each one. Until now they went in as plain edits. It works for the built-in assistant, inline AI edits, edits applied from the PDF review and CLI agents, on an Oleafly Server and in live editing with your online LaTeX service. If you want the assistant to edit directly, open Suggesting options in the editor toolbar and turn off Suggest the assistant's changes. (#620)
- A LaTeX compile with errors now shows the PDF it still made, including the first time you compile a project. A Partial PDF label on the preview opens the log, and the errors stay in the Logs tab. Your last good PDF is still the one that Oleafly shares, keeps in versions and copies with Sync PDF on compiles. (#689)
- Try to compile despite errors is now a default for all your projects, in Settings > Engines > LaTeX. Any project can choose for itself in the compile menu. (#689)
- When a compile stops at the first error or at the syntax check and there is no PDF to show, Compile despite errors makes one from what works. It is also in the command palette, and an action can run it, so it can have a shortcut. (#689)
- Compiler options: add your own options to Tectonic, pdfLaTeX, XeLaTeX, LuaLaTeX, upLaTeX, pLaTeX and latexmk in Settings > Engines > LaTeX, such as `-file-line-error`, more memory for TeX or a short log. Each option is checked as you type against the TeX distribution you use, the plus button lists useful ones, and you see the full command with your options highlighted. You can paste a whole command from another editor. Options that run programs, such as `-shell-escape`, stay behind the permission each project already has. (#689)
- Import from another editor, in Settings > Automation > Actions, also brings over the options you added to the compile commands in TeXstudio or Texmaker. (#689)
- The editor can show which block you are in. Turn on Current block rail in Settings > Appearance > Editor, and a thin line beside the line numbers runs from `\begin` to its `\end`, with a fainter line for the block around it if you want one. Point at the line to see something like `proof · lines 870–912`, and click it to jump to the other end. When the `\end` is missing, the line is dashed. It works for BibTeX entries and Typst blocks too, and it's off by default. (#712)
- Changed-line marks show what you have edited since you opened a file: `+` for a new line, `~` for a changed one and a short bar where lines are gone. Saving keeps them, and undoing a change removes its mark. Turn them on in Settings > Appearance > Editor. (#712)
- BibTeX entries fold in `.bib` files, and in `filecontents` or anywhere else you keep them in a `.tex` file. LaTeX brace groups on several lines fold as well, such as the body of a `\newcommand`. (#711)
- The Fold shortcut (Ctrl+Shift+[, or Cmd+Option+[ on a Mac) works from anywhere inside a block. It closes the block around the cursor, and pressing it again closes the next one out. Until now the cursor had to be on the block's first line. (#711)
- BibTeX inside a `.tex` file is colored like a `.bib` file, and entry keys and field names now have a color of their own. (#711)
- Indentation guides, colors for matching brackets and a minimap are three new settings in Settings > Appearance > Editor. They're off by default. (#711)

### Changed

- Your first PDF from a LaTeX or Markdown project is ready in seconds, even without internet. The installer now includes the LaTeX files most papers need, which adds about 15 MB. Oleafly used to download them during the first compile, and that could take minutes on a slow connection. It still downloads less common packages when a document asks for them.
- With system TeX, a document that has errors compiles again up to three times faster, because Oleafly keeps the helper files when the compile made a PDF.

### Fixed

- Plan mode works with a small model on your own computer. The assistant used to read the same file over and over until it reached its limit of 50 steps, so after a long wait there was no plan and no fix. Now the plan comes in its first replies and waits for you to approve it. (#660)
- A local model needs fewer steps to fix compile errors. It gets every error together with the line it points to, changes them all in one reply and compiles to check. If errors are left it tries again, up to four compiles in one turn. It stops as soon as a try fixes nothing, and tells you. (#660)
- The assistant can change text that runs over several lines in a file with Windows line endings. With any model, those edits always failed before.
- A turn on a local model ends when the model keeps repeating a step that gives the same result. Before, it went on to the step limit. It also ends when a single reply to compile errors runs on without an end. (#660)
- An error found by Oleafly's own syntax check now shows its line in the log with the place marked, as LaTeX errors do. When an inner environment is not closed, the message now names what to add, for example `\end{tabular}` is missing before `\end{table}`.
- With a model on your own computer, an inline AI edit leaves the text around your selection alone. Oleafly also sent the text after the selection, and small models wrote it again or sent back only the new part. Accepting that left you with text twice, a second `\end{document}`, or a missing paragraph. (#660)
- Accepting an inline AI edit keeps the indentation of the first line. The model leaves it out, so a nested list item in Markdown or Typst moved up a level. A space at the end of your selection stays too, and the words no longer run together.
- When a model wraps an inline AI edit in a code block, the marks around it stay out of your document. When the model runs out of room in the middle of an edit, Oleafly says so and doesn't offer the half it got.
- Ollama and other model servers on your own computer work when Windows or macOS is set to use a proxy. Oleafly sent those requests to the proxy, which answered "502 Bad Gateway". MCP servers and LanguageTool running on your computer had the same problem.
- On Windows, jumping between the source and the PDF works when the project folder has a name in Chinese, Japanese or another script that TeX writes in the Windows code page.
- On Windows, version history includes files in OneDrive and other synced folders once they are downloaded. It could take them for links and leave them out.
- A click on the PDF goes to the right place in the source while the next compile runs, and after one that fails or that you stop. The click could do nothing when the word was in another file or repeated many times.
- Suggestions, hover help and error checks in Typst and LaTeX files keep working when you type an emoji. Some emoji could stop them.
- On Windows, a save goes through when another program has the file open for a moment. It could fail with error 1175.
- With TinyTeX, documents in Russian, Ukrainian, Bulgarian and Vietnamese compile once you accept the package offers. Oleafly missed some of the packages they need. For Russian and Ukrainian it also asked TeX Live for a language file that doesn't exist.
- With TinyTeX, documents in Chinese that use `ctex` install and compile. The install could end in an error with every package in place, and the document never got a PDF. If that happened to you, compile again and accept any package Oleafly still offers.
- A document that asks for the Fandol fonts says what to do about it. TeX Live no longer has them, and Oleafly kept offering to install them.
- On Windows, Oleafly tells you when a file name has a character Windows doesn't allow, such as `:` or `?`. It used to say only that the file couldn't be renamed.
- Downloading a template pack tries again when the server is busy. One busy answer used to stop the whole download.
- If you rename or delete the main document right after it compiles, version history skips that compile and doesn't report a failure.
- When you open a file that was moved or deleted outside Oleafly, the message says it's gone and the file list updates.
- Skills load the first time you start Oleafly. They could stop with "Could not create the skills directory".
- The texts for making Oleafly the default app for your files, and for running a project's code, are translated. They were in English in every language.
- In live editing with an online LaTeX service, a change you saved in another app at the moment a co-author's text was being written to the same file could stay on your computer until the file changed again. It now reaches your co-authors right away.
- Typing right after you open another file no longer wipes it. If some text was selected in the file you came from, the first letter could replace everything in the new one. In the same way, a letter typed after a co-author, the assistant or another app rewrote the text you had selected could remove what they wrote.
- With Wrap long lines off, text you scroll sideways no longer shows through the line numbers.
- A `%` in a web address, such as the `%20` in `\url{https://oleafly.edu/a%20b}`, is no longer read as the start of a comment. The rest of the line lost its colors, the syntax check reported a brace that never closes, and a citation later on that line didn't count. The same goes for `\href` and for a BibTeX entry inside `filecontents`.
- In `.Rnw` and `.jnw` documents, a code chunk whose `<<name>>=` line is indented stays code while you edit it. After the first letter you typed in it, the editor read the chunk as LaTeX, and a `$` came out as `$$`.
- A LaTeX document that keeps its bibliography inside the file, in a `filecontents` block, no longer has every citation marked in red. The keys complete in `\cite{`, hover help and the References panel show the entries, and Go to definition and rename work on them. Preflight doesn't report the `.bib` file as missing anymore. (#711)
- Adding a citation to such a document puts the entry in the block with the others. Oleafly used to create the `.bib` file with only the new entry, and LaTeX then ignored the block, so all your other citations turned into question marks. Importing references, citing from Zotero and `oleafly cite --add` had the same problem.
- A new citation goes into the `.bib` file your document names, and Oleafly creates that file if it isn't there yet. It could end up in another one when the name was in a separate preamble file, when nobody had created the `.bib` yet, or when the folder held several documents. The citation then showed as a question mark in the PDF. `oleafly cite --add` had the same problem.
- Citing from Zotero no longer breaks the compile when the document is in a subfolder and its `.bib` file is in the folder above. The bibliography line Oleafly added had `../` in it, and some LaTeX compilers refuse to read such a file.
- Citing the same Zotero item again in a Typst project with a `.yml` bibliography no longer adds it a second time.
- If you take a paper out of your bibliography and cite it from Zotero again, its entry comes back. In a Typst `.yml` file, for example, the citation went in without it.
- One undo takes back everything a citation added to your document: the citation, the bibliography line, and the entry if the document keeps its own. You had to remove the rest by hand.
- A file in another tab or in the pane beside yours keeps its folds, its place and its undo steps when Oleafly adds something to it, such as a citation, a package or a document setting. Undo in that file takes the addition back.
- With two files side by side, the first click in the other one puts the cursor where you clicked. Until now it only switched to that file, and you had to click again.
- Files side by side all show their fold arrows. Only the file you were typing in had them.
- You can keep typing after you click a fold arrow. The click used to take the keyboard away from the text.
- Closing a dialog by clicking beside it puts you back in your text. On Windows and Linux, what you typed next went nowhere until you clicked in the editor. On a Mac, the next letter could land at the top of the file.
- Pressing Enter in the Rename dialog no longer adds an empty line to your document. In a project with several files, that line could also move the new name to the wrong place and break the `\label`.
- A rename, and the Undo button after a project-wide replace, find the right places when the text has changed in the meantime. They could write into the wrong ones. Undo also leaves another project alone if you have opened one since.
- Files with Windows line endings keep them when Oleafly changes one you haven't opened, for example when you rename a label. Oleafly used to replace all of them, and Git then listed every line as changed.
- When you fold the block the cursor is in, the cursor waits at the end of the block's first line, and opening the block puts it back. It used to stay in the hidden text, and what you typed next ended up in the wrong place.
- Fold all works when something in a LaTeX file is folded already. With a section folded it did nothing, and with an environment folded it also hid the lines below that environment. Pressing Fold twice on the same line had the same problem.
- A one-line environment inside another one of the same name, such as a small `tabular` in a table cell, no longer has a fold arrow that hides the wrong lines.
- The tooltip on a fold arrow is in the language of the app. It was always in English.
- With a Markdown file open in Visual mode, a project-wide replace, a renamed link or a changed document setting stays in the file. The next letter you typed used to bring the old text back.
- In Visual mode, a citation lands where the cursor is. The first one in a note went to its end, and one from Zotero disappeared when you typed on.
- When another app saves a Markdown file you have open in Visual mode, the cursor stays where it is and undo still works. The cursor used to jump to the end of the file.
- When another program changes a file right after Oleafly saves it, such as a formatter that runs on every save, the editor shows the new text. Oleafly could miss that change, and your next edit then made you choose between the two versions.
- On a Mac, the Home and End keys no longer type an invisible character when another app sends them, such as a macro tool. LaTeX could stop compiling at one.
- On a Mac, confirming a Chinese or Japanese word with Enter no longer saves the dialog or name field you are typing in, and dropping the word with Escape no longer closes it. Half-typed names were saved that way.
- Checkpoints no longer stop in a large project. Oleafly counted every file again in each checkpoint, even though a file that didn't change is stored only once, and stopped saving at 128 GB without a word. A 500 MB folder got there after about 260 checkpoints. The limit now applies only to an exported archive, and Export tells you when a history is too large for one.
- When a project's version history is full, Oleafly says so and asks you to delete older checkpoints. It used to stop saving without telling you.
- Glossaries that use `bib2gls` now build with the TeX Live that comes with Ubuntu 22.04, Ubuntu 24.04 and Debian 12. The older `bib2gls` in those releases couldn't work in Oleafly's build folder, so the compile failed and the glossary was missing from the PDF.
- On a Mac, a window that opens blank and gets stuck there now recovers within a minute. Oleafly already did this for a page that had finished loading, but not for one that froze while loading. The log in Settings > Logs now also says when a window stops answering.
- upLaTeX and pLaTeX documents compile with MiKTeX. MiKTeX doesn't have the SyncTeX option for them that TeX Live has, and Oleafly passed it anyway.
- A build recipe that fails no longer shows the PDF of an earlier run as if it were new.
- The PDF opens at the place you left and at the size that fits the window, also on a slow computer. It could stay at 100% and end up a page too high, and Oleafly then saved that as your place. Live pages could open up to a screen too high, and now they don't.
- The PDF still fits the window when you resize it after a look at the Logs. It used to keep its old size.
- On macOS and Linux, Fit to width from a high zoom keeps the page you were reading. The PDF could jump several pages ahead.
- On a Mac, typing a page number above the PDF and pressing Tab goes to that page. The PDF used to jump back to where it was.
- Pressing Tab to get into the PDF keeps the page you are reading. The PDF used to jump to the page above. The first Tab now stops at the PDF itself, so you can scroll it with the arrow keys.
- On macOS and Linux, Focus next part gets past the PDF. It used to stop in front of it, however often you pressed the shortcut.
- Your annotations and the changes under review are marked on the PDF also when the computer is busy. The marks could stay missing, for example after docking the PDF back in the middle of a review.
- When the PDF is in its own window, you can click Save under a review comment after the mouse has rested on it. The button's own tooltip used to cover it. Tooltips now go to the other side when there is no room at the edge of the window.
- The zoom control no longer covers the comment box when you comment on a change in the PDF.

### Security

- The collaboration server now cleans published notes with ammonia 4.2.9. Version 4.2.7 had a security advisory (RUSTSEC-2026-0756): publishing a note with styles nested more than about 75 levels deep ended in an error. The server now drops such a style and publishes the note.

## [0.6.0] - 2026-12-28

![The Actions menu open over a paper, with your own actions first, then Build and Check. Below it, the output of Pack for the journal lists its four steps, each one finished.](https://cdn.oleafly.com/images/changelog/0.6.0/cover-1024.webp)

### Added

- Pages can now change while you type, in LaTeX and Typst projects. Turn on Live pages in Settings > Experimentation, then pick Live under Recompile. A Live tab beside the PDF usually shows an edit within a tenth of a second, because only what you changed is typeset again. You can select and copy text, search, use the outline, follow links, and click a page to go to its source. While a document opens, the tab shows each step, like the PDF does. Recompile still makes the PDF, and that is the file you download and share. Projects open on the PDF tab unless you choose Live in Settings > Appearance > PDF Preview. LaTeX pages are drawn by [TeXyoN](https://github.com/texyon-org/texyon), a separate open-source engine that downloads the first time you pick Live, for Windows, Linux on Intel or AMD, and Macs with Apple silicon. Typst pages are drawn from Tinymist, from Typst 0.13 on. It's off by default while in beta. (#610)

  ![A Typst file on the left and the Live tab on the right, with the table from the code already set on the page.](https://cdn.oleafly.com/images/changelog/0.6.0/live-1024.webp)
- The choices for automatic compiling under Recompile now say when they compile and with which program: Manual, when you press Recompile, or Auto, when you pause typing. Your setting stays as it was.
- The home screen has workspaces and folders. Drag one project onto another to make a folder, drag projects and folders in and out, and put folders inside folders. A folder is the same size as a project and shows the five projects you used last, and clicking one of them opens it. Switch workspaces beside the Oleafly name or with Ctrl+1 to Ctrl+9 (Cmd on a Mac). Select several items to move them together, press M to type where they should go, and press Ctrl+Z to take a move back. Your project files stay where they are on disk, because Oleafly only remembers how you arranged them. After you update, every project is where it was until you make a folder.

  ![The home screen in the Research workspace, with folders and projects in a grid and the workspace menu open: Research, Teaching and Lab admin, then New workspace, Rename workspace, Export workspace as zip and Turn into a folder.](https://cdn.oleafly.com/images/changelog/0.6.0/home-1024.webp)
- Folders and workspaces go to your other computers with cloud sync, and backups keep them too.
- Export workspace as zip saves a whole workspace, or one folder, in a single zip. Import it in Oleafly on Windows, macOS or Linux and you get the same folders, names, colors and PDF annotations.
- Ctrl+K (Cmd+K on a Mac) works with workspaces and folders on the home screen. Make, find, open, move, rename, color, export and remove them without the mouse.
- When you open a project from a folder, Notes, a tool or another project, point at the Oleafly name to go back there or straight to the home screen. Each window remembers its own way back.
- Settings > Appearance > Folders changes how folders look: a curved or flat front, projects stacked or on a bookshelf, and names that always show or appear when you point at a folder.
- Snippets can have their own shortcuts, such as Shift+F1 or Ctrl+Alt+H. Select text and press one to wrap it in `\hl{}`, `\textcolor{red}{}`, `#highlight[]` or whatever the snippet writes, and press it again to take that off. With nothing selected, the cursor lands inside. Set a shortcut in Settings > Automation or while saving a selection as a snippet. It works in Code and Visual mode and with several selections, and snippets for different languages, or for text and math, can share one. (#674)

  ![The snippet editor in Settings > Automation, with the shortcut Shift+F2 and the text it writes: \textcolor{red} around your selection.](https://cdn.oleafly.com/images/changelog/0.6.0/snippets-1024.webp)
- The Wrap text collection has ready-made snippets for selected text in LaTeX, Typst, Markdown, Quarto and Calepin: highlight, color, strikethrough, small caps, quotation marks, footnotes, block quotes, bold symbols, braces, callouts, code cells and more. Find them with Wrap with in the editor's context menu, with F9 or in the command palette, or give the ones you use a shortcut.
- Macros and tags from TeXstudio and Texmaker keep their shortcuts when you import them, and wrap the selected text as they did there. A VS Code `keybindings.json` brings over the shortcuts that insert a snippet.
- A snippet can be for Quarto or Calepin documents only.
- Settings > Keyboard Shortcuts now has profiles. Pick TeXstudio or Texmaker, and F5 or F1 compiles, Ctrl+Shift+M writes inline math, Ctrl+T comments a line, and the rest of the keys you know work too, on Windows, macOS and Linux. You can change any key in a profile, save your own profiles, and export one to use on another computer. Each profile keeps its changes while you use another, and one click puts the original keys back. Change keyboard profile in the command palette switches as well. (#670)

  ![Settings > Keyboard Shortcuts with the TeXstudio profile picked and the profile menu open: Oleafly, TeXstudio, Texmaker, Save as new profile, From a file, From VS Code and Export.](https://cdn.oleafly.com/images/changelog/0.6.0/profiles-1024.webp)
- Shortcuts you set in VS Code can become a profile. Choose From VS Code in the profile menu, pick a `keybindings.json` file, look over what Oleafly can use, and import it. It knows VS Code's own commands and those of LaTeX Workshop.
- Many more editor actions can have a key: inline and display math, numbered equation, fractions, square root, subscript, superscript, emphasis, underline, typewriter, small caps, sans serif, list item, line break, and separate keys to comment and uncomment lines. They write LaTeX, Typst or Markdown to suit the file.
- Next tab, Previous tab and Compile without showing the PDF are new application shortcuts. They have no key until you set one or pick a profile that does.
- Actions run your own commands from Oleafly. An action can start programs such as `makeglossaries`, `xindy` or `latexdiff`, run a script, recompile, insert a snippet or do several of these in a row, in LaTeX, Typst, Markdown, Quarto and Calepin projects. Press `F9` or the new button beside Recompile, give an action its own shortcut, type its word after `/`, or pin it to the editor toolbar. Actions can use the main file, the open file, the selected text and the build folder, ask for a value first, and run when you compile, save or open a project. (#671)

  ![The action editor in Settings > Automation, with an action that saves all files, runs latexdiff against the version you name and opens the PDF in another app.](https://cdn.oleafly.com/images/changelog/0.6.0/actions-1024.webp)
- Import your user commands, tags and macros from Texmaker, TeXstudio and VS Code's LaTeX Workshop by picking a file or dropping one in. Oleafly shows each command beside what it becomes, reads only `latex-workshop.latex.*` entries from a VS Code `settings.json`, and converts TeXstudio commands you paste into an action.
- The action output pane shares its place with the terminal and lists everything that ran, with the exact commands, what they printed, how long they took and their exit codes. Click a message such as `intro.tex:12:3` to open that line.
- The command palette (Ctrl+K, Cmd+K on a Mac) now finds actions, snippets and project files next to every command, with a preview beside the list. Type `/actions`, `/snippets`, `/log` or `/files` for one kind, or `>` and a command to run it once or save it as an action.
- A project can share actions in `oleafly-actions.json`. They never run by themselves, and each person sees the commands before the first run.
- The owner of a shared project can now hand it to another member. In Manage sharing, choose Transfer ownership and pick any member who isn't a guest. You stay in the project as an editor. If the owner has left the server, an admin can pick a new owner from the Projects page of the server console. Every handover goes into the security log, and people who have the project open see the new owner straight away. This needs the next Oleafly Server release.
- Grammar checking now underlines a word written twice in a row, such as "an action action", in LaTeX, Typst and Markdown, with no AI involved. Words that can be more than one part of speech, like "action", "model" or "result", used to slip through. Repeats people write on purpose, such as "bye bye" or "ha ha", are left alone, and so is a heading's last word that opens the next line or the same word in two table cells.
- Settings > Appearance > Editor has a Right-to-left font setting for Arabic, Persian, Kurdish, Urdu, Hebrew and other right-to-left text, next to the CJK font. It applies even when the editor font has those letters too, and Latin text, commands and syntax keep the editor font. The list shows the installed fonts that have these letters and names the scripts each one draws, and you can type the name of any other font. (#668)
- Completion now offers commands with names in other scripts, such as `\متن`, once the document defines them.
- Math previews know the commands your document defines. With `\newcommand{\E}[1]{\mathbb{E}[#1]}` in the preamble, `$\E{X}$` in any chapter now shows the formula, where it used to say "Undefined control sequence". This covers the preview at the cursor, equations in Visual view, equations shown when you point at a reference, and Markdown files that define their own. Oleafly reads `\newcommand`, `\def`, `\let`, `\DeclareMathOperator`, `\DeclarePairedDelimiter` and `\NewDocumentCommand` from the main document, the files it reads, and `.sty` and `.cls` files in the project.
- Oleafly formats LaTeX and BibTeX files. Format document (Shift+Alt+F on Windows and Linux) tidies indentation and spacing, and Settings > Appearance > Editor can do it on every save, line up the `&` signs in tables, and break long lines. Only spaces and line breaks change, so the PDF stays the same.
- Grammar checking works in more than 30 languages with LanguageTool. Turn it on in Settings > General and use a server on your own computer, languagetool.org or another address. English stays with Harper unless you say otherwise.
- Projects with files in an older encoding, such as Latin-1 or Windows-1251, open now. Oleafly guesses the encoding, shows you a few lines to check, converts to UTF-8 and keeps the originals.
- Build recipes: a project can have several ways to build it, chosen in the compile menu. A recipe can run TeX code first (for a draft and a final version from one file), read the project's `latexmkrc`, pass extra latexmk arguments, or run your own steps. Recipes that run programs need your permission on each computer.
- R documents (`.Rnw`) and Julia documents (`.jnw`) work as LaTeX documents, with Tectonic and with system TeX. Oleafly runs knitr or Weave.jl first, and errors and jumps point at your own file. Until you allow code, the document builds and shows its code without running it.
- The compiled PDF can open in SumatraPDF, Skim, Okular, Zathura or any other viewer, at the line you are editing, and the viewer can jump back to Oleafly. Set it up in Settings > General > System.
- The editor and the PDF can scroll together. Turn it on in the preview toolbar.
- Preview this code compiles just the selected table, picture or formula and shows it above the text, with your own packages and commands.
- Tab leaves brackets and math. With Fast math on, Tab and Enter also move through the cells of a matrix or an aligned equation, and brackets around a fraction or a sum grow to `\left` and `\right`.
- Right-click a table in Code view to add, move, delete, cut and paste rows and columns, change alignment and borders, or line up the cells. Columns copy to and from a spreadsheet.
- Sections can move up and down with everything in them, and go one level up or down, from the Outline, the Structure panel and the command palette.
- Find and replace works across the whole project (Ctrl+Shift+H, Cmd+Shift+H on a Mac), with every match shown before anything changes and one Undo for all files.

  ![Find and replace in the project, changing ligand to growth factor, with nine matches from two files listed and the old and new words marked in each line.](https://cdn.oleafly.com/images/changelog/0.6.0/replace-1024.webp)
- Synonyms in the editor's right-click menu. English is built in, and other languages use LibreOffice's thesaurus files.
- Bookmarks on lines (Ctrl+F7, then F7 to move between them), foldable `% region` blocks, one command that numbers or unnumbers an equation, commands for highlight, strikethrough and page breaks, and lists that renumber when you move a line in Typst and Markdown.
- Snippets can be shared through a project: `*.code-snippets` files in the project folder, `.vscode` or `snippets` are read for everyone who opens it. Snippets can also work out text with `${=...}`, such as a matrix of any size, and can be limited to certain environments. Fast math has two new ones, `iden3` and `mat34`.
- The symbol palette keeps your favorites and the symbols you use most.
- `% !TeX spellcheck = de-DE` sets the spelling language of a document, and `% !BIB program = bibtex8` picks the bibliography program.
- Sync PDF on compiles can be the default for every new project. Turn on Sync PDF on compiles by default in Settings > Appearance > PDF Preview, and each project you create, import or start from a template keeps an up-to-date PDF in its folder. A project can still choose for itself in the preview's Export menu. Turn on for all does the same for the projects you already have, without changing the order of your Library.
- Scrollbars can stay in view all the time. Turn on Always show scrollbars in Settings > Appearance > App, and every area that can scroll keeps its scrollbar visible, in every window. It's off by default. (#681)
- A form field can be a slider with `kind = "scale"`, for a value on a scale. It needs `min` and `max`, takes `step` and `default`, and writes the value once, when you let go.
- A form field can hold images with `kind = "image"`: a preview with Replace and a remove button, or with `multiple = true` thumbnails you add from the project, drag into order and remove, limited by `min-items` and `max-items`. Each image has an Alt text box, written as `alt:` in its `image()` call. With `caption = true`, each image also has a caption, and the value is a dictionary, `(image: image("/photos/gate.jpg"), caption: [Entry gate])`. Picked images are written from the project root.
- The command palette (Ctrl+K, Cmd+K on a Mac) starts a blank project in one step. Type `new` and pick a blank LaTeX, Typst, Markdown, Quarto or Calepin project. It opens right away as Untitled, and the kinds you used last are listed under Recent. The template gallery has blank Quarto and Calepin documents too. (#698)
- Settings > Help & About links to Oleafly's YouTube channel, and Learn there opens the tutorial playlists.
- Oleafly signs in to Gitee and GitCode. Add an account with an access token in Settings > Integrations > Git, then publish projects, import repositories, push and pull. Gitee only lets apps create private repositories, so projects you publish there are private. If your GitCode repositories are on atomgit.com, choose Another server and enter that address. (#611)
- Firecrawl can do the assistant's web searches. Save your own Firecrawl API key in Settings > Integrations and choose it as the web search provider. The CLI uses the same key. (#663)
- A ZIP with several projects in it no longer comes in as one big project. Oleafly lists what it found, you untick what you don't want, and each of the rest becomes its own project.
- Ctrl+W (Cmd+W on a Mac) closes the editor tab in front. It keeps its usual meaning in a terminal and with Vim or Emacs keys.
- With dots or a grid behind your projects on the home screen, the pattern brightens around the pointer.

### Changed

- Recording a shortcut that another action uses now offers to move the key instead of only refusing it. Settings also points out two actions that ended up on one key, with a button to choose which keeps it. Backspace leaves an application shortcut without a key, as it already did for editor keys.
- A key you set for the editor now wins over every key that comes with a language or a tool, and the settings page no longer lists a fixed key that yours replaced.
- Settings > Snippets is now Settings > Automation, with a tab for snippets and one for actions.
- A LaTeX command now follows the script of its own name, not the text in its arguments. `\title{عنوان}` and `\section[کوتاه]{عنوان}` start at the left with the title inside reading from the right, and a command with a Persian or Arabic name starts at the right. Inside a right-to-left sentence, `\textbf{مهم}` stays in one piece with the command on its left. Typst functions work the same way. (#667)
- A line that starts with a Latin word, such as "LaTeX یک سیستم حروف‌چینی است", now starts at the right when most of its words are right-to-left. A left-to-right or right-to-left mark at the start of a line still decides its side.
- Cards for Typst function forms look like the cards in Settings, with the same border, fields, select and switch, and Clear is plain text until you point at it.
- The assistant answers much faster on local models such as Ollama or Lemonade, because it sends them far less text and only the tools a question needs. With Qwen 3.5 4B on an M3 Mac, asking about a compile error went from 179 seconds to 37. (#660)
- Two-page view opens like a printed book: page 1 alone on the right, then pages 2 and 3, 4 and 5. Turn off Book spreads in two-page view in Settings > Appearance > PDF Preview to get pages 1 and 2 side by side again.
- Imported projects are named after the document's title. If it has none, the file name is tidied up, so `rainfall_report.zip` becomes "Rainfall report". A name you type yourself is kept.
- Oleafly now counts how it's used, so we know what to build and fix next. We see installs, updates and uninstalls, and which experimental features you use. We also see your app version, OS and language. Your projects and your writing are not part of this data, and we don't sell it or share it and use the tracking exclusively for feature development.
- A new diagram starts empty, with a button that loads the example. Ctrl+A (Cmd+A on a Mac) selects everything on the canvas, and dragging over an empty part selects what's inside the box.
- "Always allow this session" on a file change now covers every file the assistant creates or edits in that session. Deleting a file still asks each time.
- Quotes, theorems and BibTeX findings have a soft tint or a thin border where they had a colored stripe down the side.

### Fixed

- Control-click on a Mac opens a right-click menu without also clicking what is under it.
- A ZIP import on Windows keeps files whose names Windows can't use, such as `fig:1.pdf` or `aux.tex`, under a close name. Files whose names differ only in capitals no longer overwrite each other on Windows and Macs.
- Importing a ZIP or a folder keeps files that are more than 16 folders deep. They used to be left out without a word. A ZIP can also have more than 5,000 files now. A ZIP whose only folder holds another folder of the same name used to fail and now imports.
- Switching to another cloud account while Oleafly renews its sign-in no longer mixes the two accounts.
- Fast math works at the start of a line inside `\[ \]`, `$$` and `equation`. Triggers such as `bmat` did nothing there.
- Every template in the template packs now works, in the app and in the CLI. About 4,100 of the 5,190 downloaded and then never appeared in New project, and `oleafly new` stopped with "The downloaded template isn't usable." That was all of the Typst and university packs and part of the community ones. Get and create project, where Open in Oleafly on the website takes you, now opens New project with that template picked. Templates you already downloaded work without downloading them again. (#690)
- `oleafly new` now downloads the fonts a template needs. It used to stop and send you to Settings > Downloads in the app.
- A downloaded template that Oleafly can't read is downloaded again when you get it. If it still can't be used, the CLI says why and the app writes the reason to its log.
- Inserting a snippet from the command palette no longer deletes the selected text when the snippet has no `$SELECTION`. The text goes into its first empty field.
- With nothing selected, a snippet such as `\hl{$SELECTION}` leaves the cursor between the braces instead of behind them.
- Changing a snippet that wraps text as you type its letter over a selection no longer turns that off.
- In the Visual editor for Markdown, a snippet from the command palette is inserted as formatted text and wraps the selection.
- An editor key recorded with Shift and a symbol, such as Ctrl+Shift+. or Ctrl+Shift+1, now works. It was saved in a form the editor never answered to. The same goes for keys recorded on a Russian, Greek, Arabic or other non-Latin layout.
- Pointing at a scrollbar shows it again. Once it had faded, moving the pointer back over it did nothing, and beside another pane a press there resized the pane. Now a scrollbar appears, wider and darker, for as long as the pointer is anywhere on its track, and you can drag it, click the track or turn the wheel over it. It works the same everywhere: the editor, the PDF preview, the Explorer, the outline, logs, the terminal, chat, notes and Settings. The handle between two panes no longer covers the scrollbar next to it. (#681)
- Closing the command palette with Escape puts the focus back where it was, so you can go on typing. Before, the next keys went nowhere.
- Setting a shortcut in Settings no longer opens the command palette when you press its keys.
- In lines that mix directions, brackets, table cells, options, amounts such as `50\%` and text after a `%` keep their order, and BibTeX fields with right-to-left values do too. Commands with Persian or Arabic names are no longer split after their first letter.
- Home, End and deleting to the start or end of a line go to the row's first and last character in lines that mix directions. They used to stop at whatever text sat at the edge of the editor. The arrow keys also follow the screen in Adlam and Hanifi Rohingya.
- On macOS and Linux, right-to-left text typed while the editor is busy stays in order. A letter could land at the start of the line.
- On Windows, clicking the PDF of a Typst project goes to its source again when the main document is in a folder, such as `template/main.typ`. Nothing happened before.
- A Typst project that uses new packages compiles the first time you open it. The PDF build and the editor used to download the same package at once, and the build could stop with "file not found" or "failed to move downloaded package directory". Packages also download several at a time now.
- A Typst package that was only partly downloaded, for example because Oleafly was closed meanwhile, is repaired when you compile. Before, every compile failed until you deleted the package's folder by hand.
- In offline mode on Windows, a Typst project that needs a package you don't have says so at once instead of first waiting for a connection.
- The editor no longer keeps showing "failed to download package" after the Typst package has arrived and the document compiles.
- In Typst projects that compile while you type, one slow compile no longer makes every later one start up to two seconds late.
- Selecting part of a right-to-left line no longer highlights text beside it that isn't selected.
- Letter spacing no longer pulls joined Arabic letters apart.
- Ctrl+B and Ctrl+I (Cmd on a Mac) work in the source editor while a Persian, Arabic, Hebrew, Russian or other non-Latin keyboard layout is on. So do bold and italic in comments, undo and redo in forms and diagrams, find and rotate in the PDF, the PDF review keys, copy and paste in the terminal, and the actions menu in quick capture.
- Switching the PDF preview between one and two pages keeps you on the page you were reading. It used to jump, so page 2 turned into page 3.
- The Linux `.deb` now installs the sound library the app needs on Ubuntu 24.04. On a system without one, `apt` could pick a stand-in, and Oleafly didn't start.
- With spelling and grammar both off, the editor now marks the line a failed compile points at, and clears the mark once the document compiles. Before, neither showed until you typed. A Preflight mark also goes away as soon as you ignore the finding or turn off Preflight hints.
- With Sync PDF on compiles on, compiling again without a change no longer adds a second copy of the version to the Versioning window. This happened after the first PDF was saved and after restoring a checkpoint. The PDF in your folder is still refreshed after a restore, and the restored version stays the current one until you change something.
- Turning on Sync PDF on compiles while the preview is out of date no longer leaves the old PDF in your folder. The next compile replaces it.
- The Structure panel no longer writes "error" beside figures and other files that were found, such as a PDF or a `.tikz` drawing.
- Opening a project no longer leaves its main file marked "The source file has not been loaded for current project analysis". That happened when the project's files changed just as the file opened, and the mark stayed until you typed or opened the project again.
- On macOS, autocorrect no longer changes MCP server arguments, custom CSS or a custom agent's definition as you type them.
- On Linux, the PDF preview no longer draws the rest of a page tiny after some figures. With WebKitGTK 2.52, everything after an image could end up shrunk into the figure's corner while the link boxes stayed where they belong.
- On Linux, a highlight in the PDF preview no longer covers the text it marks. Comments, annotations and AI findings could show up as solid blocks of color, and with dark PDF pages on, whole pages could lose their text the same way.
- Files and folders dragged from Finder, File Explorer or a Linux file manager can be dropped on the terminal, which types their paths. Claude Code and other agents running there can then open the document or screenshot you dropped. Until now the terminal only took files from the file tree. (#697)
- Reopening a project with more than one file shows its last PDF as up to date and linked to the source. Before, the PDF counted as out of date once the other files had loaded. Clicking a word in it then did nothing, or the project compiled again for no reason.
- Oleafly can remove a project's checkpoints when their lock file is missing. Before, deleting such a project left its checkpoints on disk and logged an error at every start, and resetting checkpoints failed too.
- When CNB or Alibaba Cloud Codeup asks for a password, the message no longer sends you to Settings to sign in, because Oleafly has no account for them. It tells you to set up an SSH key or a Git credential helper. (#611)
- When GitCode can't find a repository, Oleafly says there is no repository at that address or your account can't see it. The old message talked about access rights and single sign-on. (#611)
- When a push fails right after you link a project to a repository, the message gives the real reason. It used to say the push needed a pull first, even when the sign-in had failed. (#611)
- On Windows, the sidebar no longer flashes wide when you bring back a minimized window. Minimizing used to lay the whole page out again in a tiny space, so the sidebar lost its width and had to be put back. Now the page keeps its size. (#608)
- On Windows 10, Oleafly's windows no longer have dark bars on the left, right and bottom. (#608)
- Accents in math previews sit over their letter. The hat in `\hat{x}` was drawn to the right of it. Typst math previews no longer cut off what is above the capitals or below the line, such as the tilde in `tilde(Omega)`.
- The lines pinned at the top of the editor now belong to the section you are reading. Headings from earlier sections, and ordinary paragraphs with math in them, could get stuck there. (#691)
- After a `git pull`, citations, labels and the outline are up to date for files you don't have open too.
- Source Control and the Git marks in the Explorer update after you save, rename, move or delete a file.
- A diff opened from Source Control no longer stays open when you switch to another project.
- Escape in the diagram editor closes the open menu or note first. It used to close the whole editor and lose the drawing. A drawing you haven't saved is there when you come back.
- In the diagram editor, labels on filled Typst nodes are dark enough to read, connectors in a row run straight, and Mermaid nodes keep their border.
- Opening a project in a second window no longer makes the assistant cancel every request in the first one.
- The editor for approval rules shows changes made elsewhere, such as a rule you removed under Tool approvals.
- Prepare for accessible export no longer leaves out symbols such as Ω. With LuaLaTeX and XeLaTeX it now removes the old `fontenc` and `inputenc` lines that caused it, and tells you so.
- Export history is no longer written to `project.json`, where the full paths on your computer could end up in Git.
- PythonTeX runs on macOS. The error there said to install it even when it was installed.
- Word documents imported as Typst no longer stop with "label does not exist".
- Convert to a Typst project no longer stops with "a reserved project path".
- The Bilingual Chinese-English Thesis template can be created again. It asked for a font pack that doesn't exist.
- Template packs you download show up in New project right away.
- Insert figure and Insert as TikZ add the packages they need to the preamble. One Undo takes back a figure and its package together.
- After Insert figure or Import table, you can type the caption straight away. Keys did nothing until you clicked in the editor.
- `$x$` inside `\text{}` in display math no longer stops the compile.
- LaTeX files made by Pandoc no longer show false errors on their citation commands.
- `\includegraphics{example-image-a}` and the other sample images from TeX Live are no longer marked as missing.
- `.tikz` and `.pgf` files open with LaTeX colors and completion.
- `@8`, `@0` and other math shortcuts with a digit or symbol after the `@` keep their list open as you type.
- Escape after `\hline` no longer offers `\hlinefill`, a command that doesn't exist.
- Equation and Align keep the indentation of the line you use them on.
- Pressing Enter in an empty `\item[]` ends the list. It used to break the brackets apart. New description items no longer leave a space at the end.
- Choosing a heading in Typst turns the line into a heading. The `==` used to land after the text.
- Undo after changing a table in Visual mode stays at the table.
- Booktabs rules leave the column settings of your table alone, and merging cells keeps the space before `&` and `\\`.
- Go to definition works with the cursor just inside `\newcommand{`.
- Enter in Cite from project cites the first match, and the arrow keys move through the list.
- The notation table no longer runs two symbols together when one sentence explains both.
- Hover cards in Typst show headings and code properly, where you used to see raw Markdown.
- Ctrl+Y in Emacs mode pastes what Ctrl+K cut. On Windows and Linux, Ctrl+K in the editor cuts to the end of the line in Emacs mode and no longer opens the command palette.
- The Vim `/` and `:` prompts have a full-width box, so you can see what you type.
- Find in the editor takes the focus back from the PDF's find bar.
- Closing Settings with the mouse puts you back in the editor.
- Typing while a menu is open no longer writes into the document behind it on macOS and Linux.
- Long menus, such as the compile options, scroll when the window is too short for them.
- On macOS, autocorrect no longer capitalizes labels, citation keys and file names as you type them.
- Leaving full screen brings back the zoom the PDF had before, and so does leaving two-page view.
- Automatic compiles no longer pop up a message about missing characters. It is in the log, and shows when you compile yourself.
- Changing the spelling language no longer marks the PDF as out of date.
- The raw log names your main file, where it used to say `_oleafly_entry`. Typesetting and warning cards in Logs have a copy button.
- Preflight marks figures without alt text in LaTeX as you write, shows resume hints only in resumes, and no longer takes dates on the right of a resume for a second column. Overfull boxes are listed with their file and line.
- Words and grammar findings you ignore for now no longer count in the status bar. Settings shows the ones you dismissed near the top of the card.
- "PDF saved" and other export messages close by themselves after a few seconds.
- Removing TinyTeX asks first.
- When you link a research folder, the folder is a button that opens the picker. It looked like a box you could type in.
- Save as snippet no longer grows wider than the window when you select a long line.
- Long names in the Settings sidebar wrap in languages such as Spanish, French and German.
- A project you restore from the Recycle Bin leaves the list at once.

<details>
<summary>Thanks</summary>

- Qaher ([@qah-er](https://github.com/qah-er)) for #667, "Bug / UX Improvement: Keep LaTeX Source Lines LTR While Preserving RTL Arguments", #668, "Feature Request: Add a Dedicated Arabic-Script Font Setting for RTL Languages", #670, "Feature Request: Add TeXstudio and Texmaker Keyboard Shortcut Presets", #671, "Feature Request: Add a Custom User Actions Menu for Commands and Workflows", and #681, "Bug / UX Improvement: Editor vertical scrollbar does not reappear on mouse hover after auto-hiding".
- Arseni Lysak ([@Arseni10Lk](https://github.com/Arseni10Lk)) for #662, "PDF preview: comment highlight is opaque and hides the commented text", #690, "University templates can't be used: "unsupported template kind"", and #691, "Sticky scroll header pins lines from unrelated sections".
- Martin Picha ([@latorante](https://github.com/latorante)) for the lighter Typst form cards (#646), the slider (#651) and the image fields (#664).
- Komal Bhavake ([@kbhavake29](https://github.com/kbhavake29)) for #697, "Drag and drop support for files and screenshots in the integrated terminal (Claude Code)", and #698, "Add a "Blank Document" option to the new project dialog".
- Juampi ([@JuampiHernandez](https://github.com/JuampiHernandez)) for Firecrawl web search (#663).
- Jiashun Wang ([@jiashun-wang](https://github.com/jiashun-wang)) for #611, "Hope to support more DevOps platforms".
- Git Crafter ([@CodeMasters360](https://github.com/CodeMasters360)) for #674, "[Feature Request] Support for Custom User Macros & Snippets with Selection Wrapping and Keybindings".
- Masum ([@masumeee](https://github.com/masumeee)) for #660, "Different response times between Ask AI sections!".
- [@Fravoj3](https://github.com/Fravoj3) for #655, "PDF view does not render PDFs correctly".
- [@needcoder](https://github.com/needcoder) for #608, "[Bug] Explorer panel expands to its maximum width".
- Jacopo ([@koryayo](https://github.com/koryayo)) for #610, "Unexpected Project Crashes on Apple Silicon and Excessive CPU Temperature on macOS".

</details>

## [0.5.0] - 2026-12-20

![The Oleafly workspace with the editor, the PDF and the assistant open side by side, each with its own button in the top bar, and the status line along the bottom.](https://cdn.oleafly.com/images/changelog/0.5.0/cover-1024.webp)

### Added

- Persian, Arabic, Hebrew and other right-to-left text now starts at the right edge, line by line, with nothing to turn on. It works in LaTeX, Typst and Markdown, in Code and Visual view, and in diffs, notes, comments and the assistant's chat. A line that opens with `\section` or `\item` goes by the words after the command, and commands, math and citation keys still read left to right inside it.

  ![A LaTeX file with a Persian abstract whose lines start at the right edge, with a citation and a formula inside them, above an English abstract that starts at the left.](https://cdn.oleafly.com/images/changelog/0.5.0/rtl-1024.webp)
- GitHub Copilot is now a built-in agent. Oleafly runs `copilot --acp` from your
  own install of GitHub Copilot CLI, and you sign in with your GitHub account
  through `copilot login`. You get the models your Copilot plan includes. Pick
  Agent, Plan or Autopilot mode in the assistant. Research tasks stay off for it
  until a test run passes.
- You can now pick a CLI agent that chooses its own model before it has
  started. Its row in the model picker used to be empty, so there was nothing
  to click.
- Settings > General has two tabs. General keeps the everyday options, and System has the file manager entries, default apps and the terminal command.
- Oleafly loads about 160 KB less code when it starts.
- The top bar's view switch is now a row of buttons, one per pane: editor, PDF, AI assistant and terminal. Click a button to show or hide its pane, and open any combination. The buttons follow the order of the panes on screen, so moving a pane in the layout moves its button too. An open pane's button has a blue underline, and the last open pane stays open. Layout, at the end of the row, has the layout presets and Zen mode.
- Each pane button has a shortcut. Toggle editor is Cmd+Alt+K (Ctrl+Alt+K on Windows and Linux), Toggle AI assistant is Cmd+Alt+B (Ctrl+Alt+B), Toggle PDF preview is Cmd+Alt+V (Ctrl+Alt+V), and Toggle terminal stays Ctrl+`. Change them in Settings > Keyboard Shortcuts.
- Settings > Appearance > Editor has a Code and Visual switch setting: show the switch above the editor as labels (Code, Visual and Both), as icons, or as both. Labels is the default.
- Settings > Appearance > Editor picks the editor theme from cards, like the app's Theme setting, with one row for light mode and one for dark mode. Each card shows that theme's background and syntax colours. The two dropdowns are gone.
- Search in the sidebar folds away from its header, like Explorer, Outline and Structure. Its results are easier to scan: each has its file type's coloured icon, the line number in a blue badge and the matched words in orange.
- Dragging a file in the Explorer shows where it is going. A dashed outline stays on the file or folder you picked up, and a solid one surrounds the folder it will move into, or the whole list when it will move out to the project folder.
- The code editor has a status line along its bottom edge. The left side shows the line and column, and the errors, warnings and info messages of the last compile. The middle shows the word count, plus spelling and proofreading counts when there are any. The right side shows the engine, the indent size and UTF-8. Click the position to go to a line, the problems to open the Logs view, the word count to open Project info, Spelling or Proofreading to jump to the next issue, the engine to open the compile options, and Spaces to choose 2, 4 or 8. In a narrow pane the items that don't fit move into a More menu.
- Go to line is a small box in Oleafly's own style instead of the editor's built-in bar. It opens from the status line, with Ctrl+G, or with Ctrl+Alt+G (Cmd+Alt+G on a Mac), and takes a line (`42`), a line and column (`42:7`), a move (`+5` or `-5`) or a share of the file (`50%`).
- Generate a template is a chat with the assistant. Choose what you are making (Paper, Report, CV, Letter, Slides, Poster, Newsletter or Something else), then the format and a few details, and watch the request build up as you click. On Review you can rewrite the request and attach a sample PDF or a journal's guidelines before you send it. Drafts show on the left as Preview or Code, one numbered version each, and the chat stays on the right, where the assistant offers next steps as buttons or asks you a question. A draft that doesn't compile offers Fix it and Show log. Nothing is saved until you choose Save template or Use template, and closing with unsaved work asks first.

  ![Generate a template on its Details step, with LaTeX, two columns, keywords and a note chosen, and the request built from them shown below.](https://cdn.oleafly.com/images/changelog/0.5.0/template-1024.webp)
- Settings > AI Assistant > Tools has a new Assistant tools section that lists every tool the assistant can use. Tools sit in groups that fold, such as Files, Research and Figures, plus one group for each MCP server. Each tool and each group has a switch, one switch beside the Filter tools field turns everything on or off, and a tool that asks before it runs is marked. The Tools button in the assistant opens this tab. It replaces the Tools dialog and the tools table under Instructions.
- Ask AI on a selection opens the assistant's own composer under it, with the model picker, the effort control, your saved instructions and quick actions: Improve, Fix grammar, Shorter, Longer, Paraphrase, Translate, Fix the source and Find references. A short edit marks the changed words in the text with Accept and Reject. A long one opens Original and Revised side by side, and every refine keeps a version you can go back to.

  ![The Ask AI composer open under a selected sentence of an abstract, with the model picker and quick actions such as Improve writing and Find references.](https://cdn.oleafly.com/images/changelog/0.5.0/ask-ai-1024.webp)
- Find references in Ask AI turns the selection into a search, looks it up in the literature sources and adds the papers you pick to the `.bib` file, with one citation at the end of the selection.
- The command palette (Cmd+K) is rebuilt. Favorites and recent commands come first, groups have headings, and shortcuts and slash commands show as keycaps. Cmd+K inside the palette opens the actions for the selected command: run it, add it to favorites, copy its name or change its shortcut. A command with choices opens a page of them, and Backspace or Escape goes back. The palette also finds documents, and the Library's Search button opens it.

  ![The command palette with Open Diagram Composer selected and its actions open beside it: Run command, Add to favorites, Copy command name and Change keyboard shortcut.](https://cdn.oleafly.com/images/changelog/0.5.0/palette-1024.webp)
- New palette commands change the app theme, the editor theme, the accent colour and the language, cycle through the themes, zoom, change the font size, switch the layout, show or hide the assistant, turn line wrap on or off, open a settings section, open a recent project and go back to the library.
- Insert figure searches your project's images by file or folder name. Each tile shows the whole file name with its folder under it, the dialog keeps one size on both tabs, and the Grid tab sets its columns with a slider and shows the LaTeX it writes beside the grid.
- Linked folders is a sidebar section of its own beside Explorer, Outline and Structure. A file in it opens in a read-only tab that stays out of autosave, indexing, compiles and collaboration.
- New project has a shortcut: Cmd+N on a Mac, Ctrl+Alt+N on Windows and Linux.

### Changed

- The PDF preview toolbar is one row in three parts: the Logs and PDF tabs on the left, the tools in the middle and PDF preview settings on the right. Every tool is on the bar while there is room. As the preview gets narrower, tools move into More preview controls in a fixed order, and Export, the outline, Search PDF and the page number stay longest. A tool that is on has a short coloured bar under it. The toolbar no longer wraps onto a second row.

  ![The PDF preview's toolbar on one row, with the compile time on the Logs tab and the Export menu open: Download PDF, Save PDF to project, Sync PDF on compiles and Copy output path.](https://cdn.oleafly.com/images/changelog/0.5.0/pdf-toolbar-1024.webp)
- The Logs tab carries the result of the last compile in a small badge: the time it took in green, the time in amber when there were warnings, or Failed in red. The separate status text and the count of log entries are gone.
- The page number is one control with Previous, the page field, the total and Next. In a two-page spread Previous and Next move two pages.
- Annotations is one button with its count in a corner badge. The first click shows the boxes and pins and opens the list. Closing the list leaves them on the page, and clicking Annotations again takes them off. Hide annotations is gone.
- Download, Save to project, Sync PDF on compiles and Copy output path are together in an Export menu at the end of the preview's tools.
- While you review the assistant's changes on the PDF, Preview, Diff and Both are a switch on the toolbar, left of the page number. They used to be a dropdown beside Logs.
- In the PDF's own window, Keep above the main window is a button on the toolbar. In the Logs view, the compile offers and Ask AI sit in the middle of the bar and move into a More menu when it gets narrow.
- The card for a new PDF annotation has a Discard button that closes it without adding anything. Save and apply shows only for Delete, Replace and Insert. A comment is saved as written, and Revise is on its card in the Annotations list.
- PDF review moved from Settings > Experimentation to Settings > Appearance > PDF Preview and is now on by default, so Annotations and the review tools are on the PDF toolbar from the start. If you turned it off before, it stays off.
- Toggle PDF preview moved from Cmd+Alt+P (Ctrl+Alt+P) to Cmd+Alt+V (Ctrl+Alt+V), and Bookmark in Notes moved from Cmd+Alt+B to Cmd+Shift+Y on a Mac, to make room for the pane shortcuts.
- The status line no longer counts selected characters, and the word count stays at the file's total while you select text. After a clean compile it reads 0 problems.
- The spelling and quick-fix card, the error card and the folded-lines label use the same frosted card as the outline preview, without the heavy shadow.
- In menus, the row under the mouse turns grey. The blue highlight is for rows you reach with the arrow keys. On a Mac, a menu opened from the editor used to show blue on hover as well. Zen Mode's shortcut in the Layout menu is plain text, like every other menu row.
- Computer Use moved from Settings > Integrations to Settings > AI Assistant, after Tools. Error messages, the Settings tour and the agent's own replies point to the new place.
- In the New Project template gallery the buttons read Import and Generate, and the ATS-friendly and Offline filters are gone.
- Generating a template needs an AI provider from Settings > AI Assistant. It no longer falls back to a CLI agent, and without a provider the dialog says so and offers Open settings.
- Closing the last chat in the assistant closes the pane. A new chat is there the next time you open it.
- The Markdown engine is named Markdown (Pandoc) wherever the engine shows.
- Sections that fold slide open and shut: the cards in Settings, the groups in the Logs view, Checkpoints, Document insights and others. The sidebar and every other pane slide in and out too, wherever they sit, and the panes beside them follow without a jump. Nothing slides when your system asks for reduced motion.
- The editor pane can't be dragged narrower than 336 px and the PDF pane narrower than 256 px at the default text size, so their toolbars stay usable. The Markdown toolbar stays on one row and moves the buttons that don't fit into More.
- Add a collaboration server offers the public Oleafly server only after a quick check, up to 2.5 seconds, shows that it answers. That server shows the Oleafly quill as its picture.
- The PDF pane button, the preview's PDF tab and PDF files in the Explorer share a new icon, and the editor pane button has one too.
- Chat history shows each chat's date, such as Dec 13, 2026, instead of "3d ago". In the assistant's recent chats the message count is a small badge.
- The reasoning effort slider uses the Oleafly logo's colours whatever app icon you chose. The usage ring beside the model name appears once there is usage to show.
- Shortcut hints in menus and on the annotation card's buttons are smaller, and the Explorer's right-click menu grows to fit its longest row.
- Checks that are expected to fail, such as Ollama not running, no longer add a line to Settings > Logs.
- In the diagram editor's code view, Ctrl+Alt+G (Cmd+Alt+G on a Mac) no longer opens the built-in go to line bar.
- Project info opens above the word count in the status line, the same way in every kind of file. The toolbars no longer have their own Project info button, and the dot that says the language service is still being set up sits on the word count.
- In Visual view, Spelling and Proofreading in the status line take you to the next issue instead of opening Settings.
- The More button on the editor, PDF and notes toolbars is a circled ellipsis and stays plain when a pressed control is folded into it. Checked rows in those menus, such as Fast math and the PDF page views, show the blue dot the Layout menu uses.
- The Layout menu marks the current layout with a dot and has headings over the layouts and the saved layouts. Both switches to side by side on the first click, and a second click lets you choose side by side or stacked.
- Ask AI's effort control starts at Low instead of an Auto that turned into Low, and keeps thinking on once you pick it. The effort slider adds one colour per level.
- Add citation highlights the BibTeX it found, wraps long author lists and keeps the privacy note behind an info button beside the title. Clean up the bibliography explains in three steps what it will change, with Preview changes as the main button.
- Dialogs open with the cursor in the marked field or the first text field, never on a button. Escape in a dialog's search field clears it first and closes the dialog on the next press.
- In Notes the sidebar sits flush and slides in and out, tabs fill the tab row, the export menu shows file icons and the selection bubble says Ask AI.
- Sidebar rows and section headers use the same blue tint as menus when you point at them, and the list, grid and table switch shows its choice in blue.

### Fixed

- Searching template packs in Settings > Downloads now finds a university's pack when you type the university's name, in English or in its own language. "Warsaw" used to bring up only the Beamer themes, because the search only looked at pack names and descriptions.
- A LaTeX document in a subfolder now reads the files beside it. If you kept a copy of a paper in `v2`, compiling `v2/main.tex` could put the original's chapters and figures in the PDF without saying so, or stop with "File not found" for a chapter only the copy had. Paths now start from the folder of the document you compile, with Tectonic, latexmk and PhiTeX, and the project root is tried second. Typst and Markdown already worked this way.
- Compile builds the copy when one of the copy's chapters is open. It used to build the original, because Oleafly took the chapter for the original's.
- A pasted or dropped image goes in the `figures` folder beside the main document when there is one, instead of the one in the project root.
- Selecting part of a line that mixes English with Persian, Arabic or Hebrew no longer highlights words you didn't select.
- The `.msi` installer can update Oleafly again. From 0.4.8 on, installing a newer `.msi` over an earlier one stopped with error 2613, and an update from inside Oleafly closed the app and left the old version in place. The `.exe` installer was not affected.
- Linked folders show whether agents can change them. Once you approve an agent's change in a folder outside the project, that folder's card in Research workspace > Linked folders says Read and write instead of Read only, and its icon in the file tree turns from a lock into a pencil. Hover the icon to see what agents can do there.
- LaTeX command suggestions list each command once. While the language server ran, a class or package command such as `\labelenumi` showed up twice, once from the server and once from Oleafly's own package list.
- The outline rail beside the code editor shows one mark for each heading again. If a project folder had an `.aux` file from another LaTeX build, the language server put the section number in front of each title, and Oleafly took those for extra headings. Every edit then left more marks behind, so pointing at one could light up, preview or open a different section. The Outline and Structure panels listed those headings twice too.
- Section numbers no longer show raw LaTeX spacing. A style that prints "5." followed by `\enspace` now reads "5." in the outline, in label and reference hovers, and in `\ref` suggestions. Figure captions in those hovers lose their raw commands too.
- A `\section` you only show, inside `verbatim`, `lstlisting`, `minted` or `\verb`, no longer turns up as a heading in the outline, the outline rail or the breadcrumbs. Headings inside a `comment` block are left out too. Labels and `\bibitem` entries in those places are ignored as well. While you are still typing a block, the headings below it stay where they are.
- The outline rail scrolls when a document has more headings than fit. It used to run off both ends with no way to reach the rest. It follows the place you are reading, the mouse wheel moves it, and arrows at the top and bottom show when there is more.
- Attaching something no longer moves the chat. Selecting text in the editor, pasting an image, adding a file or typing several lines made the assistant's message box taller, which pushed the conversation up and flashed its scrollbar. The message box now grows over the chat, and you can scroll to anything it covers.
- Attached files are compact pills, like a text selection, so several fit on one row of the message box. Each file used to take a whole row. Clicking a pill no longer removes it, only its × does.
- The starter cards in a new chat sit in two columns at the assistant's usual width instead of one long list.
- Usage report has two tabs, Overall and Current chat. It used to stack the chat's numbers above the filters and the full report in one long page. The filters sit in a card of their own, and the date fields match the app's other fields in the dark theme.
- Usage report shows one clear message before you have used any AI, instead of two empty sections and a row of filters. If your filters hide what there is, it says so and offers Clear filters. The chosen range, such as 30d, uses your accent colour like other switches.
- Chat history has its own drawing when a project has no saved chats.
- Dragging a tab, a sidebar icon or a sidebar section now marks the exact place it will take. The box used to sit across two tabs, so you couldn't tell which side the tab would land on. Like panes, they show a dashed outline where the thing came from and a thick solid one where it will go.
- Only the pane next to the sidebar has the button that hides it. With the PDF in between, the assistant showed one as well, and the PDF kept its own when the assistant sat next to the sidebar.
- The assistant pane keeps its minimum width wherever you move it. Beside or under the PDF, or stacked with the terminal, you could drag it down to a strip too narrow to read.
- In the light theme a switch that is off has a white thumb on a grey track, instead of a dark grey thumb.
- The chosen tab sits evenly in its bar. At 110% zoom and other in-between sizes the gap above it was wider than the one beside it, and with keyboard focus a second pill showed at its edge. This covers the tabs in Settings, the usage report, the research tools and the assistant.
- The outline rail no longer gets a dark background when you point at it.
- A Preflight check with no score shows a dash in its ring, with "Not scored" underneath. The words used to spill over the ring.
- When dictation has no model yet, the message is now just "Missing dictation model".
- You can minimise the sign-in card above the assistant's message box, for every CLI agent. Anything you typed stays there, and opening it on the start screen no longer adds a long scroll. Its Google, Vertex AI and other buttons show the service's logo.
- Large Typst projects no longer fill memory while you type (#610). The preview kept every PDF it had loaded until the system collected them, which rarely happened. With a 55 MB PDF, a minute of typing took the window's process from 0.9 GB to as much as 2.5 GB, and on a Mac with little memory the window could drop back to the project list. A replaced PDF is now freed at once.
- Typing in a Typst or LaTeX project uses less CPU. Edits used to reach the language server on every key, and Typst's server rebuilds the whole document each time. They are now sent when you pause, 300 ms after the last key and 2 seconds at most, while completion, hover and saving still see the current text. In a test project the Typst server's CPU for a burst of 20 words fell from 4.49 s to 0.17 s.
- The Typst live preview rebuilds less often while you type, 6 times instead of 22 for the same 20 words. A rebuild that produces the same PDF, after an edit to a comment for example, no longer reloads the preview or sends the PDF to your collaboration server again.
- A Typst live preview or a language server that holds 512 MB or more of memory is stopped after two quiet minutes, and starts again when you go back to the editor. The live preview used to stay for 30 minutes. This works on macOS and Linux.
- Typst live previews left running after a crash or a force quit are stopped the next time Oleafly starts.
- Oleafly reads and checks each compiled PDF once. It used to read, hash and scan the same file several times for every build.
- Ticked checkboxes in Settings look ticked. The fill disappeared when the pointer moved away, although the choice was saved.
- Choosing a tab in Settings no longer scrolls the page around it. Tab bars, the editor's file tabs and the assistant's chat tabs scroll only themselves.
- The assistant's / and @ menus blur what is behind them again. They had become too see-through to read.
- In the light theme the model list in the model picker no longer has a dark tint at its edges.
- Template generation no longer gives up after 45 seconds, and saving a generated template never replaces one you already have. A template with a taken name gets a free one, such as `my-template-2`.
- Settings > Dictionary counts ignored words on its Projects tab. It counted projects, so it could show 1 with nothing ignored.
- Small switches such as Expands in the snippet editor no longer stretch across the whole row.
- The globe on the Web search tab in Settings > Integrations turns white on the chosen tab, and the System, Light and Dark icons in Settings > Appearance are centred.
- Clicking the empty part of the Ask AI panel no longer selects the whole document.
- Choosing an option from a dropdown inside a popover, such as Document settings, no longer closes the popover.
- Switching between editor groups no longer shifts the layout. Each group shows the toolbar, breadcrumbs and status line for its own file type.
- The `.bib` view's bar stays on one line in a narrow pane.
- Outline buttons no longer look black on a dialog in the dark theme.

<details>
<summary>Thanks</summary>

- [@Synismusist](https://github.com/Synismusist) for #626, "Windows updating quirk".
- Arseni Lysak ([@Arseni10Lk](https://github.com/Arseni10Lk)) for #631, "Outline rail visualization is broken sometimes".
- Mr_World_AR ([@MrWorldAr](https://github.com/MrWorldAr)) for #634, "Dynamic RTL for text editor".
- [@zhenghy-SDU](https://github.com/zhenghy-SDU) for #619, "多级文件夹多版本项目编译报错".
- Jacopo ([@koryayo](https://github.com/koryayo)) for #610, "Unexpected Project Crashes on Apple Silicon and Excessive CPU Temperature on macOS".
- [@masumeee](https://github.com/masumeee) for #641, "Quick AI Model Switching Feature".
- Jacopo ([@koryayo](https://github.com/koryayo)) for #643, "Feature: Add a search bar to the image selection window".

</details>

## [0.4.15] - 2026-12-12

![The Oleafly editor split in two, with main.tex on the left and results.tex on the right, next to the file explorer and outline.](https://cdn.oleafly.com/images/changelog/0.4.15/cover-1024.webp)

### Added

- Z.ai's GLM models have reasoning levels. GLM-5.3 and later offer Low, High and Max, with Max as the default, and GLM-4.5 to GLM-5.2 can turn thinking off.
- You can open projects in more than one window (#546). File > New Window (Cmd/Ctrl+Shift+N) opens one on the Library. Open Folder in New Window…, or Open in new window on a Library card, opens a project in a window of its own. A folder from Finder, File Explorer or a second launch gets a new window when the current one already shows a project. A project that's already open brings its window forward instead of opening twice. A search result from a project that's open in another window opens there, and that project can't be moved to the Recycle Bin until you close it. The Library in each window stays up to date when you add, rename or delete a project in another. Windows are named after their projects, a setting changed in one window applies in all of them, and the windows you had open come back the next time Oleafly starts. Closing a window saves and closes only that project, and quitting saves every window first. Only one window at a time can have a shared project live.
- Review the assistant's changes on the PDF (experimental, Settings > Experimentation > PDF review). Review on PDF, under a reply that changed the document or on a research task waiting for review, opens the compiled PDF with each change marked: the new words highlighted, a mark where words were taken out, and the earlier passage one click away with Show before. Keep, undo or comment on each change from the bar under it or from the Changes panel, move between them with J and K, then send the assistant your feedback. A research task applies only the changes you didn't undo, and your feedback sends it back to work. It works for Typst and Markdown too, and Also changed elsewhere lists text that changed as a side effect, like a renumbered equation.
- Review with AI, in the Annotations list, asks your AI provider for the problems a co-author would raise and adds each one as a comment on its passage.
- Export the PDF with annotations saves a copy of the PDF with your annotations, except the ones you resolved, as comments that other PDF readers show.
- A note open in two windows shows what you type in either window as you type. The other window used to show your edits as a change to review once they were saved.
- Undo or redo one change inside a file in the assistant's Review list (experimental, Settings > Experimentation > PDF review). Open a file in Review and each change in its diff gets its own Undo or Redo. A change is a word or phrase of prose, a command with its arguments, a formula, a whole environment when its `\begin` or `\end` changed, or a whole `.bib` entry, and code files change by lines. A change you edited after the turn is marked Edited and left alone, and the others still undo. A file with some changes undone shows Partly undone, and Undo or Undo all puts back the rest.
- You can add a Word document as a chapter. In the Add chapter dialog, choose a Word document instead of a project. Oleafly converts it and shows the chapter before anything is written, and the document's images go into the chapter's folder.
- The Oleafly agent can read the PDFs in your project, such as the papers you cite. It gets each page's text with the page number in front, and it can start at any page up to 300. It says so when a PDF is a scan with no text or is locked with a password. It used to try pdftotext, which most Macs don't have.
- Visual snippets. Give a snippet `"visual": true` and a one-character trigger, then select text and type that character to wrap it, as in Obsidian's LaTeX Suite. A `U` snippet can turn a selected `a+b` in math into `\underbrace{a+b}_{}`. A visual snippet never fires without a selection.
- Snippets read every VS Code snippet variable, such as `TM_CURRENT_LINE`, `TM_CURRENT_WORD`, `TM_LINE_NUMBER`, `CURSOR_NUMBER`, `RELATIVE_FILEPATH`, `BLOCK_COMMENT_START` and `RANDOM_HEX`, and the `kebabcase` and `snakecase` transforms. `${VISUAL}` is another name for the selection.
- A snippet inserted with several cursors gets its fields at every cursor, and Tab moves through them together, as in VS Code. It used to leave only a copy of the text at each cursor.
- The assistant can search the web with Keenable, Exa, Perplexity or Parallel, on top of Brave, Tavily and Serper. Web search keys have their own tab now, Settings > Integrations > Web search. Serper's key stays under Citations, because it also runs the Google Scholar source. With more than one key saved, you pick the provider the assistant uses. Automatic takes the first saved key in the order Brave, Tavily, Serper, Keenable, Exa, Perplexity, Parallel, so existing setups work as before. Models with a web search of their own still use it.
- The editor uses VS Code's keys for the actions Oleafly has. Ctrl+D (⌘D on a Mac) selects the next match of the word, Ctrl+Shift+K (⌘⇧K) deletes the line, F8 goes to the next problem and Alt+click (Option-click on a Mac) adds a cursor. The find bar takes VS Code's toggles and replace keys too. Settings > Shortcuts lists every key.
- F6 and Shift+F6 move the keyboard focus between the parts of the window, such as the sidebar, the editor, the PDF and the terminal.
- Shift+F10 or the Menu key opens the context menu of whatever has focus. In an editor it opens at the text cursor.
- Screen readers now hear compile results, the problem F8 lands on, each shortcut you record and a shortcut search that finds nothing. The editor has a name and tells you how to leave it with Tab.
- Key names follow the interface language, for example Strg in German and Maj in French.
- You can split the terminal dock. Split side by side (Cmd+D, or Ctrl+Shift+D on Windows and Linux) and Split stacked (Cmd+Shift+D, or Ctrl+Shift+Alt+D) show two to four terminals at once. With two or more terminals and room to spare, a list on the right of the dock takes the place of the tabs, and the terminals of a split sit under one heading in it.

  ![Two terminals side by side in the dock under the editor, one listing commits and one counting lines, with a list of terminals on the right.](https://cdn.oleafly.com/images/changelog/0.4.15/terminals-1024.webp)
- Run in terminal sits next to Copy on a one-line shell command in an assistant reply. It opens the terminal and types the command without pressing Enter, so you can check it first.
- Toggle diff switches the current agent tab between its chat and its diff. It has no key until you set one in Settings > Keyboard Shortcuts. Show diff in the command palette opens the diff too. In the diff, J and K move between changes.
- Oleafly shares your skills with Crush too. Once Crush has run on your computer, Oleafly links your skills into `~/.config/crush/skills` (`%LOCALAPPDATA%\crush\skills` on Windows), and the sharing card in Settings > AI Assistant > Skills lists Crush next to Claude Code, Codex, Cursor and Gemini. Whenever a built-in skill changes, CI now loads every built-in skill with Crush's own parser and fails if Crush rejects one.
- Copy Path, Copy Relative Path and Show in file manager have keys, VS Code's by default (#551). On a Mac they are ⌥⌘C, ⇧⌥⌘C and ⌥⌘R, on Windows Shift+Alt+C, Ctrl+Shift+Alt+C and Shift+Alt+R, and on Linux Ctrl+Alt+C, Ctrl+Shift+Alt+C and Ctrl+Alt+R. They act on the Explorer row you're on, and anywhere else on the file in the front editor tab. Where the editor already uses one of these keys, such as ⌥⌘C for a code block in Markdown, the editor keeps it. You can change them in Settings > Keyboard Shortcuts.
- Quarto and R Markdown files get the Code, Visual and Both switch that Markdown files have (#555). Visual mode leaves their own syntax as you wrote it: shortcodes like `{{< include _a.qmd >}}`, bookdown's `\@ref()` and `(\#label)`, callouts and other `:::` blocks, code chunks with their `#|` options, raw LaTeX, definition lists, grid tables and citation locators. They show as chips or as Markdown source blocks you can edit, and a file you open and save without changes comes back byte for byte.
- You can ignore any Preflight hint in the editor, such as the color or alt text hints in LaTeX and Typst, from its hover card or from the Preflight panel. An ignored hint stops counting against the score and is saved in the project, and a button at the bottom of the Preflight panel shows ignored hints again. To hide Preflight hints in the editor altogether, turn off Settings > General > Preflight hints in the editor. The Preflight panel still lists them.
- Oleafly is ready to be packaged as a Flatpak. Inside one, your software center installs Oleafly's updates, and About and Settings say so. One copy runs at a time, Settings shows `flatpak run` commands for quick capture and for the `oleafly` command line, and Start at sign-in is off, since a sandboxed app can't start itself when you sign in.
- Dictate into the assistant. Press Dictate under the message box, or run Start dictation from the command palette, and start talking. The bar shows your words as they come, and Stop puts the text at the cursor. Speech is transcribed on your computer by whisper.cpp and never leaves it. In Settings > AI Assistant > Dictation you pick a model, which downloads once: Fast (57 MB), Accurate (181 MB) or Best (547 MB). The same tab sets the language, which Whisper otherwise detects, the microphone, and whether Enter only inserts the text or sends it too. Start dictation has no key until you set one in Settings > Keyboard Shortcuts. Dictation needs macOS 13.3 or later on a Mac, and a processor with AVX2 on Windows and Linux. It works best for prose. Spoken equations come out poorly.
- Split the editor and the assistant. Right-click a tab and choose Split right or Split down, or drag a tab to an edge of the editor or of a chat. Files then sit side by side or stacked, and you can watch several chats at once. Drag the line between two groups to resize them, or double-click it to even them out. The group you clicked last is the one that compiles, shows its outline and opens new files, and each project keeps its layout.
- Visual mode draws TikZ pictures in place: tikzpicture, circuitikz, tikz-cd and pgfpicture, with the packages, libraries and macros from your preamble. Click a picture to see its source. A picture that uses remember picture or overlay stays as source. Visual mode also hides the begin and end lines of minipage, subfigure and subtable panels, as it does a figure's.

  ![A section in Visual mode in the light theme, with its TikZ diagram of the growth factor cascade drawn in place above the caption.](https://cdn.oleafly.com/images/changelog/0.4.15/tikz-1024.webp)
- PDF annotations can edit your source (experimental, Settings > Experimentation > PDF review). The card for a selection switches between Comment, Delete, Replace and Insert. Save and apply makes the deletion, replacement or insertion in the source at once, and Save and revise has the AI rework the passage from your comment. A comment can also ask for Rewrite, Shorten, Clarify, Add citation or Correct. Revert takes an applied change back out. The Annotations list filters Open and Done, groups the AI's findings, yours and the ones that need placing, and has keys: J and K move, A applies, U undoes. A deleted annotation can be restored, and so can Delete all.
- A project's cover can be any color. Custom color, at the end of Project color in a Library card's menu, opens the system color picker, and `color:custom` in Home search finds those projects.
- Settings > AI Assistant > CLI agents checks for newer versions of Claude Code, Codex and the other agents on your computer, when you open it and every hour while it stays open. An outdated agent shows its version, the newest one and the command that updates it. Update runs that command where Oleafly can, and Copy command copies it where it can't. Check now checks at once and then says when it last checked, and you can turn the automatic checks off. A bridge older than the one Oleafly ships is listed there too, with its own Update.
- In Settings > AI Assistant > CLI agents you can hide an agent from the model picker, or drag it to another place in the list. A hidden agent keeps its conversations and settings.
- Claude Code's card in Settings > AI Assistant > CLI agents has Load my Claude Code MCP servers. Turn it off to start Claude Code with only Oleafly's own tools.
- When a CLI agent offers a long context, as Claude Code does, a Context window menu under the message box switches between 200k and 1M tokens. 1M needs a plan or key that allows it, and it uses your allowance faster.
- A CLI agent can use files outside the project once you allow it. When it asks for one, the approval card names the folder, and approving links that folder to the project: read only when the agent wanted to read, read and write when it wanted to change something. Later requests in that folder go through like the project's own files, and unlinking it in Linked folders closes it again. The project, Oleafly's data folder and any folder that holds either are still refused, and so are requests from research tasks, subagents and remote sessions. These requests used to be refused with only a notice.
- The terminal has a right-click menu with Add to chat, Copy, Paste, Select all, Find in terminal, Clear and Scroll to bottom. Add to chat puts the selected lines in the assistant's message box without sending them.

### Changed

- Citation Search in Settings is now Citations, and it lists only paper sources. Each source folds open like the AI provider list. The note on sources that need no key moved behind an info icon, and the Serper card now says its key also lets the assistant search the web.
- The Git hosting tab in Settings > Integrations is now just Git, with the Git logo.
- Scrollbars show only while you scroll, and the thumb is a little wider and round. The highlight in tabs and switches slides to the one you pick. Selected cards have a thicker border, and a button that removes something turns red when you point at it.
- Themes change colors only. Corners are as round in every theme as they are in Oleafly's own.
- A VS Code snippet file named after a language, such as `latex.json` or `markdown.json`, now applies to that language only, as it does in VS Code. Its snippets used to show up in every language. Scopes for Quarto, R Markdown and the LaTeX Workshop languages (`doctex`, `latex-expl3`, `rsweave`) count too.
- An unknown variable such as `${name}` in a snippet becomes a field that holds its name, as in VS Code, instead of plain text.
- A collaborator's name no longer covers the line above their cursor all the time. It shows for a few seconds after they move or type, and again when you point at their cursor, in the code editor and in Notes. To keep names on, or to show them only when you point, change Settings > Appearance > Editor > Collaborator names.
- On Windows and Linux, New note in Notes is now Ctrl+N, so that Ctrl+Shift+N can open a new window. A shortcut you set yourself stays as it is.
- Tooltips open when a control gets keyboard focus, stay open while you point at them, and close with Escape.
- Keyboard focus is easier to see. Buttons, menu items, tabs and rows fill with a tint, and cards and switches change their border colour. Windows High Contrast and the Increase contrast setting are respected.
- On Windows and Linux the Notes outline moved from Ctrl+Shift+K to Ctrl+Shift+Q, because Ctrl+Shift+K now deletes a line.
- The assistant pane has agent tabs. Each tab is one conversation with the Oleafly assistant or a CLI agent, with its own model, run and diff, so several can work at once. + opens a new tab. Double-click a tab to rename it, or drag it to another place. The same line has a sidebar toggle when the assistant sits next to the sidebar, plus the pane's actions: Chat history, Float the assistant, Tools, Usage report, MCP settings and the assistant's settings. The message box always sits at the bottom, even in a new chat. Your messages sit on the right. Each reply starts with the steps behind it: Working for 12s while the turn runs, then a Worked for 9.6s fold with one line per step, such as Read main.tex. A status line above the message box counts the steps done and the files changed so far.
- The model picker has a rail down its left side with Favorites, your providers and the CLI agents on this computer. The star on a model adds it to Favorites, a provider's older models fold into Legacy models, and Cmd+1 to Cmd+9 (Ctrl on Windows and Linux) pick the row with that number. CLI agents are picked here too, so the Oleafly Agent and CLI Agent switch at the top of the panel is gone. Plan, Web and the persona sit in the row under the message box, right after the approval mode, and fold into More controls in a narrow panel. A CLI agent's own settings show up in that row too, and you can pick its model and mode before your first message: its session starts as soon as its tab is on screen, and the picker shows the models the agent offered last time until then. If no provider is set up yet, Use a CLI agent on the assistant's start screen switches to one.
- Approval requests no longer show as a card in the conversation. A strip docks on top of the message box instead, with the command or the file on one line, Decline and Approve. A file change shows its diff there before you approve it. Its … menu has Cancel and Always allow this session. CLI agents, subagents and apps connected over MCP ask through the same strip, one request at a time.
- Time spent waiting for your approval no longer counts toward the assistant's time limits for a tool call or for a whole run. If the assistant has already given up on a request, approving it late no longer runs it.
- A message you send while the assistant works waits as a dashed bubble at the end of the conversation, with Send now, Edit and Remove. Send now replaces Steer now.
- Open diff, in the card under a turn that changed files, opens the turn's diff. In a wide pane it opens beside the chat, and Close hides it again. In a narrow pane a Chat and Diff switch sits at the top of the tab instead. A tab with no changes has no switch. The diff shows every file of the turn in one scroll, unified or split, with line wrap, a switch that hides whitespace changes, a file tree and a menu for earlier turns. Each file's header has Revert or Reapply, like its row in the card. The Diff tab in the editor area is gone.
- A note's assistant uses the same message box, model picker and approval strip. Hide prompt folds it into a pill that names the model or agent in use. Before the first message, History sits above the box when the note has saved conversations, and New chat joins it once a conversation is open.
- Chat history lists every conversation in the project, with the Oleafly assistant and with CLI agents, newest first under Today, Yesterday, Previous 7 days and Older. Each row names its assistant or agent. Rename and Delete appear when you point at a row, and search covers both kinds.
- The strip under the message box shows the project's cover and name and the Git branch. Click the branch for a list you can search, with the current branch and any branch in use by a worktree marked. You can switch or create a branch there without leaving the assistant.
- A chat you start with + can work in its own tree, so two agents don't write to the same files. In a Git project the chat gets a new worktree on its own branch, starting from your current files with any edits you haven't committed. Untracked files over 20 MB stay out of it. In a project without Git it gets an Oleafly copy of the folder. Before the first message, the Workspace menu under the message box chooses Current checkout or New worktree (Project folder or Own copy without Git). The tab's diff shows exactly what that chat changed. Apply to project merges it into your project and lists any file that changed in both places, and Discard removes the tree.
- The PDF you open in a new window now does everything the PDF pane does: reviews of the assistant's changes, annotations and Review with AI, SyncTeX in both directions (Typst too), find, the outline, logs and the PDF shortcuts. Your reading spot and zoom carry over when you dock it back or close it. It stays above its project window while Oleafly is active, and steps behind it while that window shows a dialog, a menu or the command palette.
- Typing or pasting in the editor's Find box goes straight to the first match after the cursor and selects it, as in VS Code. A match that is off screen scrolls to the middle of the editor, so you no longer press Enter to see it. Find and Replace also stopped autocorrecting what you type.
- Document insights and Document settings open as panels under their toolbar buttons, like Project info, instead of covering the window. Each count in Document insights opens its list in place, and every entry still jumps to its source. The note on where numbers and pages come from moved into an info button next to the title.
- Checkboxes are round, like the other check marks in the app.
- LaTeX and Typst packages open in a popover from the toolbar. In the list, Copy line is now Copy, and a package's Options field fills the row.
- New research project no longer shows a card for the first research task. The task is still created with the project.
- In LaTeX math, a subscript or superscript now takes in more than letters and digits as you type (#567). Brackets go inside it, so `a^(0)` becomes `a^{(0)}` and `e^-(x+y)` becomes `e^{-(x+y)}`. So do commands with arguments, such as `x_\mathrm{max}` and `x^\frac{1}{2}`, and the limits under `\sum`, `\prod`, `\lim` and the like: `\sum_i=1^n` becomes `\sum_{i=1}^n`. Typst does the same for `sum`, `product`, `lim` and the rest. A `}` typed at the end of a group closes the argument around it, so `\frac{x^10}{2}` comes out whole. `e^x+y` stays as you typed it, since it means e^x + y. To keep a `+`, `-` or `/` in the script instead, turn on Settings > Appearance > Editor > Keep operators in subscripts and superscripts.
- A comment marker in the editor's margin sits on the first line of a wrapped paragraph, level with the line number, instead of half-way down it (#561). When a line has more than one thread, the marker shows how many, and clicking it lists them with their authors, quotes and reply counts, so you can pick one. Notes markers show the count too. A card you open from the editor lights up and then fades back over three seconds. The Comments icon shows a dot when someone else has commented, replied, edited or resolved a thread since you last opened the tab.
- Reasoning effort is a slider under the message box for every model and CLI agent that has levels, with the model's default level marked. Ctrl+T steps to the next level, and on a Mac it's Control-T, not ⌘T. It used to be a menu with no key.
- The bar under an inline AI edit has buttons with text: Accept (Enter), Reject (Escape), Retry and Open in chat. When the AI hands back the same text, the bar says so instead of offering an empty change.
- Under a reply that suggested changes to a note, a line counts them and the lines they add and remove, and Review steps through them. Once you're done it says Accepted, Rejected or how many you accepted, and it tells you when a suggestion couldn't be placed in the note. The review bar sits at the bottom of the note, above the message box, with text on every button. CLI agents' replies no longer show their raw edit blocks.
- When a CLI agent summarizes the earlier part of a long conversation, its steps show Summarizing earlier context and then Summarized earlier context, and the row opens to the summary when the agent sends one. For Claude Code and Codex, Auto-compact under the message box sets when that happens: when the agent decides, or at 50%, 75% or 90% of the context window.
- The usage ring next to Send lists the tokens each model used in a CLI agent's conversation, and its tooltip says how much of the context window is in use.
- CLI agents and the commands they run get a slightly lower CPU priority, so typing and compiling stay smooth while an agent works. To run them at normal priority, turn off Keep Oleafly responsive in Settings > AI Assistant > CLI agents.
- When a CLI agent needs you to sign in, a notice docks above the message box, and Oleafly reconnects by itself once the sign-in command in the terminal finishes. If an agent still hasn't stopped 10 seconds after you press Stop, Disconnect ends it. A CLI agent tab with no project open offers Use Oleafly Agent.
- The Agent and model menu in New research task has a search box.
- The assistant's conversation and message box use the whole width of the pane.
- The chat minimap shows in any wide chat with two or more prompts, CLI agent tabs included. Its marks widen as you point at them, a card previews each prompt and its reply, and the arrow keys, Home and End move between them.
- Pointing at a mark on the outline rail shows that section's title, page and first lines in a card. The marks keep a narrow column of their own beside the scrollbar, so they never cover your text.

  ![A card next to the outline rail showing the section title, its page and its first lines.](https://cdn.oleafly.com/images/changelog/0.4.15/rail-1024.webp)
- The PDF's zoom buttons moved from the toolbar to a frosted bar at the bottom of the page, which shows when you point near it, zoom or scroll. Two-page view fits both pages across the pane, and one-page view fits the page.
- The sidebar has the same color as the editor in Oleafly's light and dark themes, and its section headers line up with the editor's toolbar. Menus, dropdowns and popovers have a frosted, see-through background, solid on Linux or when Reduce transparency is on. A selection in the editor covers the text on each line, as in VS Code, instead of the full width.
- Settings > Logs has an Info tab next to Warnings and Errors, each tab counts its entries, and the trash button clears only the level you're looking at. On All it still clears everything.
- When a compile succeeds without writing a log, as clean Typst and Markdown builds do, the compile log says so, for example Compiled in 1.7s with no warnings or errors, instead of Compile output will appear here.
- Terminals keep running when you switch to another project in the same window or reload the views, and come back with their output. Quitting, restarting or closing a window asks about every terminal still running a program, even when the terminal panel is closed. While the panel is hidden, its toolbar button pulses as long as a program runs, and a terminal you haven't renamed shows that program's name.
- A shell that stops right after it starts, or ends while out of view, stays open with Restart and Close. Links in terminal output open with a plain click at a shell prompt, and quoted paths with spaces and `file(12,3)` locations link too.

### Fixed

- A file the assistant creates gets its text. It used to be created empty while the chat showed the lines it meant to write.
- Docking the PDF window back or closing it no longer leaves a hidden window behind, which kept using memory until you quit.
- An annotation you sent to the assistant is marked Resolved once you accept the change that answers it. If the passage is rewritten, its mark shows Needs placing instead of spreading over the whole paragraph.
- In a Typst project, an error caused by another file could stay after the cause was gone. `#include "chapter.typ"` often kept its red "file not found" mark after you created chapter.typ, until you reopened the project, and deleting the file sometimes showed no error at all. The editor now always shows Tinymist's latest check.
- A Typst or LaTeX file you opened from the explorer stayed unchecked until you typed in it, with no error marks and no hover. A Typst file that something else wrote, such as the assistant or a git checkout, also never showed the errors Tinymist had already found in it.
- In a Typst project, the first click in the PDF, and the first Show in PDF, could wait 30 seconds before anything moved (#573). It happened after you opened the project, and again after 10 minutes without a sync. The first one now takes about a second, and the rest answer at once.
- In a shared project, clicking a word in the PDF while a co-author typed often left the cursor where it was, with only the Add comment button showing (#573). The cursor now goes to the word you clicked. Show in PDF gave up the same way while they typed, and now marks the line.
- If Oleafly crashed or was force-quit on macOS or Linux, the Tinymist preview server behind Typst sync kept running in the background. Oleafly now stops those servers the next time it starts.
- Clicking text in the PDF centres the word you clicked in the source, even inside a paragraph taller than the editor (#584). The editor used to centre the middle of the paragraph, which could leave the word above or below the part you could see. Jumping to a comment, a suggestion or a collaborator now lands on the exact spot too.
- Find next and Find previous centre a match inside a long paragraph (#270). Before, the match could stay off screen, and two matches in one paragraph scrolled to the same place. A match under the find box or the pinned section headings no longer counts as visible.
- Picking a project search result in the sidebar or the search bar selects the words that matched. It used to put the cursor at the start of the line, which in a long paragraph could be a few screens away from the match.
- With sticky scroll on, the cursor no longer slips under the pinned section headings as you move up. With line wrap off, a jump to text past the right edge scrolls the editor sideways to it.
- Selecting text, typing a snippet's trigger over it and pressing Tab now wraps the selection, as in VS Code. `${TM_SELECTED_TEXT}` used to come out empty, so `\hl{${1:${TM_SELECTED_TEXT}}}` gave `\hl{}` (#575).
- Text expanders such as Raycast, Alfred and TextExpander turned "msas" into "msasM" instead of "MS-AS" (#575). They delete the abbreviation with Backspace and then paste. On macOS the paste could arrive before those Backspaces, which then deleted the end of the pasted text. The editor, Visual mode and notes now apply the keys in the order you pressed them.
- After you replaced all the text, or a selection that held a snippet's field, Tab kept walking the old snippet's fields instead of expanding the next trigger. An edit like that now ends the snippet.
- A snippet's regular expression transform now runs its else branch when the expression doesn't match, as in VS Code.
- Export as Word left equation references in the later chapters of a long book as raw labels, like "Equation (eq:20-5)", because it read the numbers from only 20 of the build's files. It now reads up to 200.
- In a shared project, a collaborator's cursor jumped back a few characters while you typed, often onto the line above, and then jumped forward again. Their app sent its cursor back after each of your keystrokes, and that position arrived after you had typed more. A cursor now stays put when a late position only trails your own typing, and Oleafly no longer sends your cursor when only someone else's edit moved it.
- While a collaborator typed, their cursor sat one letter behind their text and caught up in small jumps. It now moves past each letter as it arrives. In Notes, the mark beside a collaborator's paragraph no longer hops to the paragraph above while you type.
- In Notes, text you select inside a block preview, such as a cell of a CSV table preview, stays selected. Anything that redrew the note, such as a collaborator's cursor, find or the code highlighter, used to take the selection back, so in a shared note it rarely lasted long enough to copy.
- Adding a chapter from a project converted from Word broke the build. The chapter now brings the counters, boxes and @ macros it uses, takes its title from the document's own heading, and adds the table packages it needs to the main file. The packages it lists for you to add by hand no longer include ones that load only on some engines.
- Clicking Ignore, or a fix such as Use ~, in the hover card over an underline left the card open, so it looked like nothing had happened. The card now closes when you click (#566).
- Oleafly's built-in skills failed to load in coding agents that follow the Agent Skills format strictly, once Oleafly shared them into `~/.claude/skills` or `~/.agents/skills`. Their metadata held lists and nested fields where the format allows only text. The skills now keep plain text there, and skills you install from the skill shelf are converted the same way.
- Some tooltips and menus kept showing an action's default key after you changed it. They now show your key, and so do the command palette, the shortcut reference and Settings (#565).
- With Cancel focused in a confirmation dialog, Enter ran the action anyway. Enter now presses the button that has focus.
- Screen readers found a second close button behind every dialog. It's hidden from them now, and the panel dividers, the notification area and the close button on notifications have names in your language.
- On a Mac the shortcut list showed ⇧⌥F for formatting a Typst document, a key that types a character there instead. Typst formatting has no Mac key now.
- The PDF in its own window stays on your page and keeps its zoom, rotation and two-page view when a compile finishes, as the docked PDF does (#550). It used to jump back to the first page at the fitted zoom.
- Project search results show the words around the match on a long line, such as a LaTeX paragraph written on one line, with … in front. They used to show the line's first 200 characters, which often left the match out.
- Pointing at a link or a file in your source, such as the URL in `\href` or `\url`, a `\subfile`, `\import` or `\bibliography`, a Typst link or a Markdown link, no longer shows an Unresolved reference card.
- Claude Code's subagents no longer end the conversation. Their tools and approvals show in the conversation that started them.
- An agent bridge that Oleafly installed keeps working after you move the data folder.
- Reopening Oleafly no longer shows an error for a CLI agent conversation that was idle.

### Security

- Oleafly now uses serde_json 1.0.157. Version 1.0.151 had two security advisories (RUSTSEC-2026-0649 and RUSTSEC-2026-0650): reading a RawValue out of untrusted JSON could skip its validation, and parsing untrusted input into a Value could overflow the stack.

<details>
<summary>Thanks</summary>

- [@ssbodda-powern](https://github.com/ssbodda-powern) for #270, "Search Display", #561, on the comment markers in the margin, #566, "Ignore Rules is not working", #575, "Snippet Expansion", and #584, "PDF to Source".
- Jack Wu ([@a-green-hand-jack](https://github.com/a-green-hand-jack)) for #465, "RFC: Review AI edits on the compiled PDF, change by change".
- Danish Rafie Ekaputra ([@0xRafie](https://github.com/0xRafie)) for #546, "Open a second project in a new window".
- [@SungManhin](https://github.com/SungManhin) for #550, "New-window PDF preview resets to first page and loses scroll position/zoom after recompilation".
- Xavier S. Zhou ([@Xiao0219](https://github.com/Xiao0219)) for #551, "File tree / editor tabs: default keybindings for Copy Path / Copy Relative Path (VS Code parity)".
- Richard (Dien Giau) Bui ([@diengiau](https://github.com/diengiau)) for #555, "Quarto markdown or Rmarkdown does not have code/visual/both switch in the editor".
- Ilya Bogin ([@ilya-bogin-keenable](https://github.com/ilya-bogin-keenable)) for #564, "Web search: add Keenable as a search connector".
- Arseni Lysak ([@Arseni10Lk](https://github.com/Arseni10Lk)) for #565, "Show custom keybindings in tooltip shortcut hints".
- [@ForbesHu](https://github.com/ForbesHu) for #567, "Enhancement of curly brackets auto-completion for sub- and super-scripts".
- Jacopo ([@koryayo](https://github.com/koryayo)) for #568, "[Collaboration]: Persistent collaborator labels obstruct the editor and cursor positioning issues".
- [@gian-didom-emovo](https://github.com/gian-didom-emovo) for #573, "Bidirectional source-to-output synchronization not working in shared Typst documents".
- [@yuhoocom](https://github.com/yuhoocom) for #576, "[BUG] Bundled skills fail to parse in Crush (nested map under `metadata`), and a request to support Crush".

</details>

## [0.4.14] - 2026-11-28

![Settings, Snippets in Oleafly, with snippet packs on the left and a list of triggers with their names, languages and where they expand.](https://cdn.oleafly.com/images/changelog/0.4.14/cover-1024.webp)

If Oleafly is helping with your research, a thesis or a course you teach, I'd really love to hear about it. Even a one-liner in [Who's using Oleafly?](https://github.com/Oleafly/Oleafly/discussions/502) makes my day 💚

### Added

- Snippets for LaTeX, Typst, Markdown and BibTeX. Type a trigger and pick it from the completion list, press Tab, or let it expand as you type. Settings > Snippets lists every snippet, with a form to write your own and a box to try one before you save it. While you type a trigger, a hint names the snippet Tab will insert, and a snippet hint always wins over an AI suggestion. Tab moves through a snippet's fields. A field can follow another one, like a label that follows the caption, or list the project's images, labels and citation keys. The Fast math packs add Castel-style math shortcuts such as `//` for a fraction. Turn them on from the editor toolbar. Save as snippet turns a selection into a snippet, and Insert snippet in the command palette lists them all. Your snippets are JSON files in VS Code's format, and VS Code snippet files can be imported.

  ![The New snippet form with a figure snippet whose fields show as chips, and the Try it box expanding the fig trigger.](https://cdn.oleafly.com/images/changelog/0.4.14/snippets-1024.webp)
- Turn limits for the Oleafly agent in Settings > AI Assistant > Instructions. Steps per turn goes up to 2,000 for long tasks, and above 50 a turn can run for 8 hours. You can also cap the output tokens of each reply and set a token limit for the whole turn. That count includes subagents and is estimated when a provider doesn't report usage, and a turn that stops on it says so in the chat. Empty fields keep the current defaults.
- AI completions suggest how to continue a line while you write. Turn them on in Settings > Experimentation, and when you pause typing in a LaTeX, Typst or Markdown file, a continuation appears in dim text after the cursor. Press Tab to accept it, or press Escape or keep typing to dismiss it. Words show up as the model writes them. Typing the same letters keeps the rest of the suggestion, a backspace brings an earlier one back at once, and the next suggestion is fetched ahead, so Tab shows it straight away. Pick the model in Settings > AI Assistant > Instructions. A fast or local model answers quickest. Suggestions need an API provider, since CLI agents aren't used for them, and they don't show in Visual mode. Each request sends about 5,000 characters before the cursor and 1,000 after it to that model.
- A project can hold more than one format. With Follow the open file under Compile target, a Markdown, Typst or Quarto document open in a LaTeX project compiles with its own engine, and so does a complete LaTeX document in a Quarto, Typst or Markdown project. The main document and the project's settings stay as they are, so a LaTeX paper can keep its meeting notes in Markdown and its slides in Quarto. README, CHANGELOG, LICENSE, AGENTS.md and CLAUDE.md files still compile the main document, and so does a file another document includes or imports. Code only runs for the main document, so a notebook compiled this way that needs its code run offers to become the main document. Click-to-jump between source and PDF works for documents in the project's own format.
- Change main document in the compile menu lists every document in the project. Pick one in another format and the project switches to that format. Set as main document in the file tree now takes any document too, in library projects as well as opened folders.
- Visual mode has its own settings in Settings > Appearance > Visual mode. Pick a typeface or any installed font, the text size, line height, paragraph spacing, a first-line indent, justified text, the line width, and the font, size and color of headings. A preview next to the options changes as you go. The settings cover LaTeX and Typst, and a switch gives Markdown in Visual mode the same look. In Visual mode, the settings button above the editor opens this tab, and Visual mode settings in the command palette opens it from anywhere, Zen mode included.

  ![The Visual mode tab of Settings, Appearance, with typeface choices and a live preview of a heading and two paragraphs.](https://cdn.oleafly.com/images/changelog/0.4.14/visual-1024.webp)
- LaTeX compiles follow the open file. A file with its own `\documentclass` compiles by itself, and a chapter compiles the document that includes it. A paper, its supplement and a response letter can share a project without Set as main document or `% !TEX root` comments. Other files compile the main document, and while a `.bib` file or an image is open, Oleafly keeps compiling the last document. To always compile the main document, pick Always the main document under Compile target in the compile menu.
- Right-click a file or folder in the file tree to copy its full path or its path inside the project, or to show it in Finder, File Explorer or your file manager. Editor tabs have the same items. Right-click the empty part of the tree to copy or show the project folder.
- When characters are missing from the PDF because the default font, Latin Modern, doesn't have them, the Logs panel offers a setup for New Computer Modern, which looks nearly the same and has them. It only changes the text font, so math stays as it is.
- pdfLaTeX's "Unicode character ... not set up for use with LaTeX" error has a plain explanation.
- Projects on the latexmk engine can now compile with PhiTeX, if you have it installed. Turn on PhiTeX engine in Settings > Experimentation, and pdfLaTeX and XeLaTeX projects build with `phitex build`. Click-to-jump between source and PDF works as before. LuaLaTeX projects, and computers without PhiTeX, keep using latexmk. If your own PhiTeX settings fetch packages from Shelf, Oleafly's compiles do too, and offline mode limits them to packages you've already downloaded.
- Preflight has a Writing style check for LaTeX papers. It finds slips reviewers notice: a missing space before a parenthesis, a citation without `~`, straight quotes, a citation in the abstract, an equation with no closing punctuation, a table caption below its table, and a name typed out when you defined a macro for it. Most findings have a Fix button, and Fix all applies them at once. The same checks underline the source as you type, and a switch in the check turns the underlines off for a project.

  ![The Writing style check in the Preflight panel with a style score of 98 and a finding about an equation, next to that equation in methods.tex.](https://cdn.oleafly.com/images/changelog/0.4.14/style-1024.webp)
- Choose a writing style for the project in that check. CVPR-style adds Table written in full, numbered equations and floats at the top of the page, and Oleafly picks it by itself when the project loads cvpr.sty or a sibling style.
- Select text, right-click and choose Make a style rule to add your own find-and-fix rule. Oleafly shows how many places it matches before you save it. Rules are saved in project.json, so your coauthors get them too.
- The Writing style check also finds a bold value in a results table that isn't the best in its column, one name spelled several ways (its fix defines a macro and uses it everywhere), a symbol defined with two meanings, and promises like "see the supplementary material" with no reference behind them. Put the reviews in a reviews.md file and each point shows up at the table, figure, equation or section it mentions.
- Table from file can bold the best value and underline the second best in each column, higher or lower is better per column. Keep linked to the data file now works for LaTeX tables too, and the editor offers to update the table when the data file changes.
- The figure dialog has a Grid tab for LaTeX. Pick several images, set the columns, headers and row labels, and drag a zoom box on the first image to add an enlarged inset to every image. Editing a grid image in Visual mode opens the whole grid again.
- The command palette has Notation table, which builds a table of the symbols you define in the text, and Add chapter from another project, which copies a paper into a thesis as a chapter with its figures, definitions and bibliography and renames macros and labels that clash.
- Settings > Appearance has a Theme picker under Appearance. Pick one theme for light mode and one for dark mode. Light mode has Oleafly, Charcoal, Ink, Quiet gray, Atom One Light, GitHub Light and Islands Light. Dark mode has Oleafly, Charcoal, Ink and Quiet gray too, plus One Dark Pro, One Dark Pro Darker, One Dark Pro Flat, GitHub Dark, Islands Dark, JetBrains Dark and Darcula. A theme sets the colors of the whole app, menus and dialogs included, and how round the corners are. Anything you set in Theme customization still wins. The accent colors now start with Theme accent, which follows the theme you picked, and any other accent you choose replaces it.

  ![The Theme section of Settings, Appearance in the light theme, with a row of light themes and a row of dark themes and Oleafly picked in both.](https://cdn.oleafly.com/images/changelog/0.4.14/themes-1024.webp)
- Notes have an outline rail like the source editor's: a short mark for each heading at the right edge of the note, with the section you're reading highlighted. Hover over it or click it to see the headings, and pick one to go there. It stays hidden when a note has fewer than two headings or no room beside the text.
- PDF dark mode has a third choice in Settings > Appearance > PDF Preview: Match app theme. Pages go dark when the app does and look as printed again when it turns light, so dark mode at night no longer needs a second click in the PDF toolbar. Dark pages use the dark theme's page colors, which means One Dark Pro gets a One Dark page. If you picked a light tint such as sepia for light mode, light mode keeps it. Clicking the invert button in the preview toolbar sets the choice to On or Off. Off is still the default.
- Quick capture can stay ready all the time. Turn on Keep quick capture ready in Settings > Keyboard Shortcuts and Oleafly opens in the background when you sign in. Closing the window leaves Oleafly in the menu bar on macOS, or in the system tray on Windows and Linux, so the shortcut keeps working. The icon's menu has Quick capture, Open Oleafly and Quit. Linux desktops without tray support get no icon.
- Annotate the PDF preview and send your annotations to the assistant (experimental, Settings > Experimentation > PDF review). Select text and pick Comment, Delete, Replace or Insert, or turn on Annotate a region and drag a box around an equation or figure. Each annotation is drawn on the page with a number and pinned to the source, so it's placed again after a recompile, and one that can't be found is marked Needs placing instead of disappearing. Send to assistant adds the selected annotations as chips, for the built-in assistant or a CLI agent, with their file and lines checked again when the message goes out. The Annotations panel sorts them into Needs placing, Drafts, With the assistant and Resolved. Resolved starts folded, and Oleafly remembers for each project whether you opened it. Each annotation shows its change: replaced and deleted text struck through in red, and new text in green. Drafts are selected for sending, and clicking an annotation's number adds or removes it. Annotations are saved in the project's state folder and stay on this computer.
- Packagers and administrators can run Oleafly with their own TexLab and Tinymist. Set `OLEAFLY_TEXLAB` or `OLEAFLY_TINYMIST` to the program's full path and Oleafly starts that program instead of the TexLab it downloads or the Tinymist it ships with. The version comes from the program itself. A Tinymist built for one Typst minor version doesn't start for a project on another one, and the editor says why. A wrong setting shows its reason in the editor and the app log, and Oleafly doesn't download a build in its place. The details are in docs/language-server-toolchain.md.
- Save the instructions you add to AI edits again and again, such as "Keep the original formatting" or "Don't change quoted text", and pick them when you edit. Type one in the inline AI box and choose Save instruction, or add and edit them in Settings > AI Assistant > Instructions. They show as chips in the inline AI box and under Ask AI on a selection, with the ones you use most first. Pick several and they all go with your request, whether you type something, pick a preset or send them on their own. A pick stays on for your next edits until you turn it off (#487).
- Live editing with your online LaTeX service now covers review. Comments and tracked changes from the web editor show in the Comments panel and in the editor, in Code and Visual mode. You can reply, edit and delete your own messages, resolve, reopen and delete threads, and comment on a selection. Accept or reject one change, all the changes in a file, or every change in the project. Turn track changes on for yourself or for everyone. Reviewers can only suggest. A self-hosted server without the review module still shows tracked changes and says that comments aren't available there.
- The project's chat works in the Chat panel while you're live, with math and links drawn the way the web editor draws them. You can edit and delete your own messages. People shows members, pending invites and people who left, by name, wherever a name appears.
- History lists the project's versions on the server with their authors. Compare a version with the current text, add and remove labels, restore a file or the whole project, or download a version as a ZIP.
- The compiler, main document, main bibliography, spell check language and TeX Live image follow the project's settings on the server, in both directions. So do words you add to the dictionary.
- Open a project from your account live without importing it first, put a local project on the server and keep editing it live, and accept invitations and share links in the app. Two accounts on the same server can each be signed in, and each project goes live as the account it belongs to.
- Visual mode and Notes work while a project is live, and so does the Markdown toolbar's comment button.
- `oleafly remote live` keeps a folder live from the command line: coauthors' edits land in the files, your saves reach the server, and each change prints as an event. Press Ctrl+C to stop. Edits that weren't sent yet are kept and sent once on the next start. It refuses while the app has the same project live, and the app refuses while the command line has it.
- The assistant can open a project from the server live, after you approve it, and its edits merge with what your coauthors type in the meantime.
- Click-to-jump between source and PDF works with the PDF in its own window. Click a word in the separate PDF window to open the source at that spot in the main window, and press Cmd+Shift+J (Ctrl+Shift+J on Windows and Linux) or Go to PDF to highlight it in the PDF window. Go to PDF keeps your editor layout instead of docking the PDF back.

- R and Python install from inside Oleafly. Settings > Engine lists them under Languages. When one is missing on macOS or Windows, Download fetches the official installer, checks it and opens it, and Check again finds it once the install is done. On Linux it shows the command to run instead. Once R or Python is there, Oleafly installs knitr, rmarkdown or Jupyter if they're missing. When a compile stops on a missing R package or Python module, the error offers to install it and compiles again afterwards. For a Python module it names the package, such as scikit-learn for `sklearn`. Packages other than knitr, rmarkdown and Jupyter install only in a project that allows code.
- Quarto web pages in the preview have their own toolbar. Zoom, page numbers, reader view and rotation are gone there, and full screen, the pop-out window, invert colors and download work on the page. Copy output path copies where the built page or PDF is on disk, in the preview and in the pop-out window.
- Save HTML to project saves the web page you see as one HTML file with its styles inside, so it opens anywhere. Sync HTML on compiles writes it again after every compile, like Sync PDF on compiles. Pages of a Quarto website or book share their styles, so these two aren't offered there.
- Web page dark mode in Settings > Appearance > PDF Preview darkens Quarto web pages in the preview. It starts on Match app theme, so a page goes dark with the app, while pictures, videos and canvases keep their colors. A page that is already dark is left as it is. The invert button in the preview toolbar switches it to On or Off.
- Export as PDF, Export page as PNG and the preview's download button work for a Quarto document that builds a web page. Oleafly renders it again through Typst, so you get a print layout without installing TeX, and a document that names its own PDF format keeps it. Render the whole Quarto project in the compile menu builds every page of a website or book, so links between pages work in the preview, and a Quarto book exports as one PDF or Word file.
- With Follow the open file, a Typst, Markdown or Quarto file that no other document includes compiles on its own while it's open, also in a project of its own format. Files of a `_quarto.yml` project still compile with the project. Whenever Compile builds a file other than the main document, a play mark appears next to that file in the file tree, and clicking it compiles. If the file was never compiled, the preview says so and offers Compile now.
- Project info has a Code on this computer section in Quarto, Calepin and latexmk projects. Run this project's code when compiling turns code on or off, like the Compile menu does. In a folder you haven't trusted it offers Trust this folder first, and Stop trusting this folder also turns its code off.
- In a live project, a file the web editor links to a URL or to another project opens read-only, with a bar that names its source. Owners and editors can fetch it again with Refresh from source, in that bar or from the file's menu in the file tree. If you changed a linked file in your folder, your version stays on this computer.
- In a project with comments, select text in the PDF and choose Comment for coauthors to start a comment on the matching source. It works with PDF review turned off too.

### Changed

- Oleafly opens at the size and place you left it, maximized again if you left it maximized, on the screen you left it on. The first launch still fills the screen. If that screen is gone, the window opens in the middle of the main screen, and a window bigger than the screen is shrunk to fit. On Linux with Wayland, where apps can't place their own windows, only the size is remembered.
- App updates follow Settings > Downloads > Sources. When a release has a copy on `mirrors.oleafly.com`, Oleafly downloads the update from there first and from the release on GitHub if that fails. With Original hosts chosen it uses GitHub only. The signature check is the same whichever address answers.
- You can see through the quick capture window to what's behind it. On macOS it opens on the screen with the pointer, over full-screen apps too, and leaves Oleafly's main window where it was.
- In the dark theme, dialogs, editor hover cards and switches take their colors from the theme, so Theme customization and theme files change them as well.
- Turning PDF dark mode on or off in the preview window now does the same in the main window, and the other way round. Before, each window kept its own setting until you restarted Oleafly.
- In PDF dark mode, figures included from PDF or EPS files keep their colors, as photos and screenshots already did. That means `\includegraphics{plot.pdf}`, plots exported from matplotlib or Inkscape, and PDF images in Typst. Figures drawn in the document itself, such as TikZ, PGFPlots or an SVG image in Typst, still follow the dark page. So do small marks like plot markers and slide bullets, and text set inside an included PDF. A figure saved with wide empty margins keeps only what it draws, not a white box the size of its page (#506).
- With a light page tint such as sepia, pictures now take the tint along with the page. They keep their own colors only on a dark page, where they would otherwise turn into negatives.
- Submenus in the layout menu and in the toolbar's More menu open to the left, with the arrow on the left, so a submenu no longer covers the menu it came from.
- Reset pane arrangement explains what it does when you point at it, and its name fits on one line.
- In the file tree's menu, Open, Set as main document, Insert link and Copy link have icons like the other items.
- The More views button sits at the edge of the sidebar instead of a gap away from it.
- The editor's outline popover has the frosted glass background of Advanced filters in the library.
- Notes suggestions mark removed and added text with the same red and green as the git diff view.
- Signing in to your online LaTeX service starts from tiles: one for Oleafly and one for each browser it finds, with the browser's own logo. Every one starts signed out, so any account works. Importing cookies instead lists your browser profiles under the names you gave them, including the ones with no cookies yet, and tells you when a profile is signed in to the account you already use. Manage sign-ins lists your sign-ins on every server, so you can add one, switch to it or remove it.

- Oleafly no longer makes itself the default app for .tex, .typ and Markdown files. On macOS and Linux it asks once which types should open in Oleafly, Quarto and R Markdown files (.qmd, .Rmd) included, and Settings > General > System integration has a Make default button for each type. The Windows installer lists Oleafly under Open with for these files and leaves your default apps alone. If an earlier version made Oleafly the default for Markdown files on Windows or Linux, the update hands them back.
- Double-clicking a file in Finder, File Explorer or your file manager opens the project it belongs to: the nearest folder above it with `_quarto.yml`, `latexmkrc`, `main.tex` or an `.Rproj` file. Oleafly never goes up into your home, Desktop, Documents or Downloads folder for this. A folder opened only to show one loose file stays out of your library until you open the folder itself.
- The "root:" label next to the Compile button is gone. When Compile builds a file other than the main document, its tooltip names the file and why, such as a `% !TEX root` comment or a chapter it includes, and the play mark in the file tree shows which file it is.
- Allowing code for a project lasts until you turn it off. Cloud sync, sync with your online LaTeX service, `git pull`, a sync from the command line and a coauthor's change of compiler no longer turn it off, and neither does switching to another engine and back. Sharing your own project on a collaboration server keeps it trusted on this computer.
- When a Quarto document builds only with code allowed, the message says why: the project has Quarto extensions or `_environment` files, or the document adds a filter, uses a shortcode that isn't built into Quarto, passes options to the PDF engine or reads a file outside the project.
- A Quarto or Calepin project that allows code compiles when it opens only while Auto compile is on, so its code doesn't run until you ask. Until then the preview says the document hasn't been compiled yet and offers Compile now.
- Cloud sync, live editing and sync with your online LaTeX service leave out Python and R environments, such as a virtual environment, a conda environment or `renv/library`, and caches such as `__pycache__`, `.ipynb_checkpoints`, `.Rproj.user` and a knitr `_cache` folder, along with the `_book` and `_site` folders a Quarto project builds. `.Renviron`, `.Rhistory`, `.RData` and `.Ruserdata` stay on this computer too, because they can hold passwords or keys.
- When a document asks only for formats the preview can't show, such as Word or an rticles journal format, the Logs panel names them and says the preview shows the web page instead.
- The slash menus for LaTeX, Typst and Markdown and the LaTeX @ shortcuts are snippets now. Settings > Snippets lists them under Built-in, where you can change a snippet or turn it off, turn a whole set off with its switch, and use Restore to bring back the original.

### Fixed

- The assistant and CLI agent panels no longer jump up and down or leave an empty band under the steps while an agent works. Agents that run many tools, like Hermes, made the list misjudge where its rows were. It also stays where you are when you scroll back up to read during a run.
- On Linux, the AppImage starts system tools without its own libraries, so making Oleafly the default app for .tex, .typ and .md, refreshing the app menu and showing a file in the file manager work on Arch and CachyOS.
- On Linux, an AppImage in a folder you can't write to, such as one under /opt, offers the download link instead of an update that fails with "temp directory is not on the same mount point as the app".
- With a German or other non-English system language, Oleafly recognizes a missing Perl for TinyTeX, a full or read-only disk when saving checkpoints, a Hermes command that isn't installed on a remote machine, and a missing R package in a Quarto document.
- When the system trash fails, cloud sync's fallback moves a deleted file to Oleafly's trash across drives instead of skipping the deletion.
- Moving panes no longer breaks the workspace with "The panel layout hit a snag". Moving a pane next to another one in the same row or column, such as the AI assistant to the left of the files, could leave the panel library out of step with the panes on screen, and it threw an error. If the layout ever fails now, Oleafly builds the panes again, then goes back to the default arrangement, and shows the reload message only if both fail. Open files, chats and terminals stay as they were.
- While you drag a pane by its title bar, the whole pane is tinted, not only the bar. The place it will land has a stronger tint.
- Switching from PDF view back to Split or Source view keeps the cursor, the selection and the scroll position in the editor. If you scrolled the PDF to another part of the document while the editor was hidden, the editor opens at that part instead (#534).
- The same layout can't be saved twice under two names. When the layout on screen is already saved, Save current layout says under which name, and the layout menu checks one saved layout, not several. Each saved layout shows a small drawing of its panes instead of a bookmark. Manage layouts lists the saved layouts by name, and each name opens Rename, Replace with current layout and Delete. Replace with current layout is only offered once the panes changed.
- Saving a layout right after the panes were set up again, for example after applying a saved layout, saves the sizes on screen. It used to save older sizes.
- A pane drag ends when the mouse button is no longer held, even if the button was released over the PDF.
- In dark mode, Advanced filters no longer shows a grey patch in its top-left corner when the library is in list view.
- New research project: the project preview changes as you type, without loading placeholders, and shows the files for a sample name before you type one.
- On macOS, text in light themes looked thinner and paler than in other apps, because Oleafly drew all of it with the lighter smoothing meant for light text on dark backgrounds. Light themes now draw text the way macOS and VS Code do, so the editor, Notes and the rest of the window show a font at its real weight. Dark themes look as before. A light editor theme or Notes code theme in a dark app, or a dark one in a light app, follows its own background, and so does a background color you set for the app or the editor (#529).
- PDF dark mode turned every photo on a page into a negative once the page had more than 32 pictures, as in a grid of photos made in PowerPoint. Each one now keeps its colors (#506).
- A photo that covers most of a page, such as a full-bleed image, keeps its colors in PDF dark mode. Scanned pages still go dark, whatever color the paper is. So do slide backgrounds and pages pulled in from another PDF at any size, while the photos and figures on them keep their colors.
- In PDF dark mode, thin gaps between photos that almost touch stay dark. They used to show as white lines.
- In PDF dark mode, a photo inside a figure with transparency no longer leaves a light patch in the top-left corner of the page.
- Inline AI edits follow your Custom instructions in Settings > AI Assistant > Instructions. The setting says they go with every AI request, but only the assistant used them.
- Typing in the inline AI box and then clicking a preset such as Improve sends both. Before, the preset replaced what you typed.
- While the inline AI box is open, Escape in the command palette, a menu or a dialog closes that instead of the AI box, and Enter in a dialog no longer accepts the suggested edit.
- After you accept, reject or close an inline AI edit, the keyboard goes back to the editor. Before, focus stayed on the page and editor shortcuts such as Cmd+L did nothing until you clicked the editor again.
- A Quarto folder opens as a Quarto project. Oleafly reads `_quarto.yml` and opens the article or first chapter it names. It skips Quarto's own output (`_book`, `_site`, `_manuscript`, `_freeze`, `_extensions` and the project's `output-dir`), and the `.tex` or `.typ` file Quarto keeps next to a notebook is no longer taken for the main document.
- When a folder has a complete LaTeX document and a Typst or Quarto document side by side at the top, Oleafly asks which one is the main document. Before, it always picked the LaTeX one.
- After you restore an older checkpoint, Versioning tags it as Current and the restore message names it. Before, nothing showed which version your files were on. Compiling after a restore, with no edits, no longer works through the whole project again each time. Version history in Notes tags a restored version the same way. When your edits bring the files back to an older checkpoint, the next compile tags that one as Current.
- Checkpoint version numbers stay put. Deleting V2 no longer turns V3 into V2, a number is never reused, and an exported archive brings checkpoints back under their own numbers. Keep latest also keeps the checkpoint tagged Current, so trimming history right after a restore no longer deletes the version your files are on.
- In a folder you opened that has no main document, the compile button now works when the open file is a complete LaTeX document.
- On Linux, the research roots menu says Show in file manager instead of Show in Explorer.
- When a file left over from an earlier compile is damaged, the Logs panel says so and offers Recompile from scratch. Before, it suggested a typo in a command and pointed into the build folder, and with Stop on first error every later compile failed the same way. When the document itself writes a line LaTeX can't read back, the panel says that instead and names where it usually comes from, since recompiling from scratch won't help.
- With the built-in engine, each entry under Missing characters in the Logs panel names the file and line of the character and opens it. A character that is missing on several lines gets an entry for each line. With XeLaTeX and LuaLaTeX, where the compiler gives no line, Oleafly looks the character up in your files.
- An error inside `align`, a beamer frame, `tabularx` or a long caption opens the line with the mistake instead of the closing line, and the card shows that line with a mark under the command.
- An error that comes from a command you defined opens the definition.
- An error in the built bibliography opens the entry in your `.bib` file. Before, it pointed into a file in the build folder.
- A broken entry in a `.bib` file that BibTeX reads shows in the Logs panel with its file and line. Before, the built-in engine said nothing and left the reference incomplete, and latexmk only told you to read the `.blg` file.
- A brace or `$` that is never closed opens where it starts. An environment that is never closed opens at its `\begin` line instead of at `\end{document}`.
- One missing file or package shows one error. Before, the built-in engine could list a hundred. The same error is no longer listed several times.
- A label defined twice lists both places, and a warning from inside a package opens the line that loads the package.
- A line that is too wide opens the line with the text. At the end of an included chapter it used to name the main file.
- The "Float too large for page" and "float specifier changed" warnings open the float.
- With latexmk, a missing `\input` file opens at the line that asks for it.
- An error in a file with a long path keeps its file name. The log cuts long names at 79 characters, and the Logs panel used to show the cut-off name.
- Updates download from the release's own address. The update feed pointed at GitHub's API, which allows 60 anonymous requests an hour for each network address, so on a shared network Update now could fail with "Download request failed with status: 403 Forbidden". Every release since at least 0.4.7 was affected, up to 0.4.13.
- The outline shows every Typst heading the compiler reads, including indented headings, headings deeper than six levels and `#heading[...]` calls. Before, it only listed headings that started a line with one to six `=` (#428).
- The outline numbers Typst headings from the last compile, the way the PDF bookmarks do. Appendix letters from `#set heading(numbering: "A.1")` and unnumbered headings come out right too (#429).
- A Markdown file's outline lists the same headings Pandoc reads, including ones with seven or more `#` and ones underlined with a single `=`.
- On macOS, Left or Right at the start or end of a text field could still add an invisible character after the fix for #445. The webview sometimes types the arrow key's older control code instead of the Apple code point, and Oleafly now drops both.
- In live editing, when a coauthor deletes a file you have unsent edits in, Oleafly keeps your text in a copy next to it and the removal notice names the copy. Before, the notice sometimes only said the file was removed. If the file left your disk first, your text was dropped, and a copy saved after the notice was never mentioned. What you type in the file's tab before it closes now goes into the same copy too. It used to be thrown away.
- In live editing, deleting a file yourself while it's open closes its tab once the deletion goes through. Before, the tab stayed attached to the deleted file, and text you hadn't sent could turn up as a copy that nothing mentioned.
- Importing from your online LaTeX service offered only Try again when the saved server couldn't be reached. It now lets you switch to another server.
- Approval cards for assistant tools that don't change a file, such as a literature search, now say what the tool will do.
- `oleafly watch` rebuilds when a folder is renamed or moved into the project.
- A line of text between two list items in a comment or chat message stays where you wrote it. It used to move below the list.
- Copying your sign-in from a browser asks you to confirm once, in the system dialog. It used to ask twice.
- When a file changed both in your folder and online while live editing was off, the next start put your version over your coauthor's. Both changes are kept now, and where they touch the same words Oleafly asks which to keep.
- Edits you make while live editing is off are sent at the next start. Before, some stayed in the folder until you changed the file again, a new text file was never created online, and edits made before a first start that couldn't connect could be overwritten later.
- One file or folder that can't be read no longer keeps the rest of a live project from being sent.
- When your sign-in to an online LaTeX service ends, Oleafly asks you to sign in again. Before, it could say you no longer had access to the project.
- Pausing live editing while a request was still running could fail and say another window had the project live.
- Allowing code for a project survives renaming or moving its folder on the same drive. A choice you made in an earlier version is kept.
- After you press Stop, Auto compile waits for your next edit instead of starting the build again.
- Typing while Auto compile builds a Quarto or Calepin document no longer stops the build halfway to start over, so its code isn't cut off and run again each time you pause.
- Picking another main document or turning code off while a compile runs stops that compile first. Turning code on and off quickly in the Compile menu no longer drops the second change.
- When a Quarto web page fails to build, the preview keeps the last page that built instead of going blank.
- Equations in a Quarto web page show in the preview instead of staying as raw TeX. Oleafly has Quarto write them as MathML unless the document picks its own `html-math-method`.
- On macOS, R plots in a Quarto document built with Typst no longer fail when XQuartz isn't installed. Oleafly draws them as PNG at 300 dpi unless the document picks a figure format.
- When a Quarto PDF build fails or you stop it, the half-written `.aux` and `.toc` files beside the document are removed, so the next build starts clean.
- On a Mac without Apple's developer tools, Oleafly no longer takes the `/usr/bin/python3` placeholder for Python, which only offers to install those tools. Settings > Engine offers the Python installer instead.
- Holding down a key on a switch in Settings turns it once instead of flipping it on and off.
- The missing characters notice goes away when you open another project. Each project you compiled used to leave one on screen.
- An inline AI edit of whole lines, such as a triple-click selection, keeps the line break after them. The next line used to be joined on.
- A literature search by the assistant shows how many papers it found. A search across every index used to arrive cut off partway through a record, so the row said 0 papers and the assistant read broken results. Abstracts are now shortened, and papers that don't fit are counted so the assistant can search again with a narrower query.
- A `\label` with braces in it, such as `\label{sec:\textit{a}}`, no longer stops the compile with an unmatched brace.
- Moving or deleting an open file outside Oleafly closes its tab. The tab used to stay open with the old text, and saving it brought the file back at its old place. Unsaved edits are kept and saved where the file was.

<details>
<summary>Thanks</summary>

- Yuji Catadori ([@qgrav](https://github.com/qgrav)) for #484, "Support PhiTeX as a LaTeX engine".
- Teng Qin ([@palmtenor](https://github.com/palmtenor)) for #428, "Incorrect regex causes missing Typst section from Document Outline", #429, "Have section number for Typst Document Outline", and #541, "Consistent handling of the page number field".
- [@Floresiensis](https://github.com/Floresiensis) for #485, "Visual mode: change font and other settings".
- Angelk90 ([@Angelk90](https://github.com/Angelk90)) for #494, "Restoring an older version does not update the version indicator".
- Masum ([@masumeee](https://github.com/masumeee)) for #487, "Custom AI Instructions and Reusable Setup Commands for Editing".
- Xavier S. Zhou ([@Xiao0219](https://github.com/Xiao0219)) for #505, "PDF dark mode: add a 'follow appearance mode' option so the PDF darkens with the app theme", #506, "PDF dark mode: vector figures (\includegraphics PDFs / Form XObjects) still invert; extend the figure-preserving layer to them", #509, "File tree: add Copy Path / Copy Relative Path to the context menu", and #510, "Compile target should follow the active file".
- Roberto Di Remigio Eikås ([@robertodr](https://github.com/robertodr)) for #470, "Support explicitly configured, externally managed TexLab and Tinymist".
- Richard (Dien Giau) Bui ([@diengiau](https://github.com/diengiau)) for #515, "Not Allow to Change Project Type (Engine)".
- Faisal Albasu ([@albas99](https://github.com/albas99)) for #518, "Remember previous window state on launch".
- [@ssbodda-powern](https://github.com/ssbodda-powern) for #529, "Editor text renders noticeably thinner and lighter than VS Code on macOS (Font Smoothing & Variable Font Weight)", #534, "Remember cursor/window position when switching views", and #536, "Support for Snippets".
- [@mofoni](https://github.com/mofoni) for #542, "LLM-Panel glitching out while task is running".
- [@SungManhin](https://github.com/SungManhin) for #543, "Support source–PDF navigation when the PDF is opened in a separate window".
- Jack Wu ([@a-green-hand-jack](https://github.com/a-green-hand-jack)) for #465, "RFC: Review AI edits on the compiled PDF, change by change", and #476, "feat: annotate the PDF preview and send annotations to the assistant".
- PJ-Pandalin ([@Pandalin98](https://github.com/Pandalin98)) for #531, "feat(agent): configurable execution budgets for the built-in assistant".

</details>

## [0.4.13] - 2026-11-20

![A CSV file of single-cell measurements open as a table in Oleafly, sorted by pulses per hour, with the file tree on the left.](https://cdn.oleafly.com/images/changelog/0.4.13/cover-1024.webp)

If you use Oleafly for your research, a thesis or a course, add a line to [Who's using Oleafly?](https://github.com/Oleafly/Oleafly/discussions/502) with where you use it and what for.

### Added

- Edit a project from your online LaTeX service live with your coauthors while they keep using its web editor. Typing, new files and renames reach both sides within a second or so, you can see where each person is working, and if the connection drops you keep typing and it all catches up when you're back. No Git token is needed. If your account signs in with Google, your institution or a passkey, use Sign in with your browser. It's experimental: turn it on in Settings › Experimentation.
- Double-click a `.tex`, `.typ` or `.md` file in Finder, File Explorer or a Linux file manager and it opens in Oleafly, in a tab inside a project for its folder. Oleafly also becomes the default app for these files, on macOS and Linux the first time it runs and on Windows when it's installed. If you already picked another app for one of them, that app stays the default.
- You can now set the reasoning effort for a custom provider. Turn on Send reasoning effort when you add or edit it, and the effort menu in chat offers Low, Medium and High, which Oleafly sends as `reasoning_effort`. If the server rejects the field, testing the model tells you, and so does the chat, along with how to turn it off.
- **Add custom provider** in Settings > AI has a llama.cpp preset. Pick it and it fills in `http://localhost:9931/v1`, where `llama-server` listens by default. Leave the key empty unless you started the server with `--api-key`. When you click Add provider, Oleafly checks that the server is running and loads its models.
- When you zoom the app with a shortcut or from the command palette, a small bar at the bottom of the window shows the new zoom level. Use its − and + buttons to zoom out or in, or Reset (Cmd+0 or Ctrl+0) to go back to 100%. It goes away after two seconds, unless the pointer is resting on it.
- The source editor has an outline rail halfway down its right edge: a short mark for each heading, with the section you're reading highlighted. Hover over it or click it to see the outline, with section numbers and the PDF page of each heading from the last compile, and pick a heading to go there. In a project split across files, it shows the whole document from any file the main document includes.
- HTML files have Code, Preview and Split modes, like Markdown. The preview shows the page as a browser would, with its images, styles and scripts from the project, and reloads each time you save. Links to other sites open in your browser. The preview can't open hidden files and folders in the project, and it loads nothing from other websites, so a page that pulls scripts or fonts from a CDN shows without them.
- The source editor highlights HTML, JavaScript, TypeScript, JSX, TSX, Python, R, Julia and SCSS files. Before, they showed as plain text.
- `.bib` files have a Preview mode too: a searchable list of the references in the file, with title, authors, year and venue. Pick one to see its entry in the source beside the list.

  ![refs.bib with the source on the left and the reference list on the right filtered by ERK, the picked entry highlighted in the source.](https://cdn.oleafly.com/images/changelog/0.4.13/bib-1024.webp)
- CSV and TSV files open as a table in Preview, with filtering, sorting by column and a summary of each number column, and Excel or OpenDocument spreadsheets (`.xlsx`, `.xls`, `.ods`) open straight into that table instead of as unreadable text.
- Images can be zoomed with the buttons in the corner, a pinch or Ctrl-scroll (Cmd-scroll on a Mac), and each image keeps its zoom and scroll position while the app is open.
- A PDF you open from the file tree has the same toolbar as the compiled PDF preview: page numbers, zoom and fit, search, the PDF's outline, page layout, rotation, dark mode and full screen. It opens fitted to the width and remembers the page you were on.
- Slide decks written in TSX open in the editor. A deck lives at `slides/<name>/index.tsx` in the Open Slide format, so decks you already have work unchanged. Preview or Split shows the slides as you type, with their steps, transitions and images from the project, and the speaker notes for the slide on screen sit underneath. Present a deck from the start, from the current slide or with the presenter view, as you would a PDF. The arrow keys play each step before moving on to the next slide.
- Whiteboards. Name a file `something.excalidraw` and it opens in the editor as an Excalidraw canvas, where you can sketch diagrams and figures by hand. What you draw is saved to the file a moment after you stop, and changes made to the file from outside show up on the board. The board follows the app's theme and language, works offline with its handwriting fonts built in, and opens where you left it while the app is running.
- The outline numbers LaTeX headings from the last successful compile. Starred headings stay unnumbered, and after an edit a number can be out of date or missing until you compile again.
- Settings has a Logs section, between Experimentation and Help. It lists what the app recorded, newest first and grouped by day, with a search box and tabs for warnings and errors. Click an entry to see everything it recorded and copy it. You can export the logs to a zip, open the log folder or clear them. Entries now survive a restart, and project IDs, file names and prompts are never written to disk or included in an export. When the same error comes in a burst, it's recorded once, followed by a line saying how many more came in the next 10 seconds. A build that stops on errors in your document shows as a warning, so the Errors tab keeps to failures in Oleafly and its engines. Reloading the window doesn't log errors for views that were still loading, and a PDF that a stopped build left half-written is skipped rather than reported as broken.

  ![Settings, Logs with four build entries, the newest opened to show its fields, two of them marked private and left out of exports.](https://cdn.oleafly.com/images/changelog/0.4.13/logs-1024.webp)
- In LaTeX math, typing a second letter or digit after `^` or `_` wraps the script in braces: `x^10` becomes `x^{10}` and `x_ij` becomes `x_{ij}`. More letters and digits go inside the braces, and anything else steps past the closing one. In Typst only a leading sign is grouped, so `x^-1` becomes `x^(-1)`. Turn it off in Settings > Appearance > Editor > Brace subscripts and superscripts.
- The Markdown toolbar in Code mode has the same buttons as Visual mode and writes the same Markdown. When the pane is narrow, groups of buttons fold into a ⋯ menu.
- Underline, strikethrough, highlight, text colour, superscript and subscript in Markdown now show up when you build a PDF.
- Notes have a selection menu, an emoji picker and code blocks.
- You can comment on a shared note while it's live, the way you comment on a project file. Select text and pick Add comment, or open Comments next to Outline and Info. Comments are never written into the note's Markdown.
- Paste a link to a post on X into a note and pick Embed post. The note keeps the post as an `x-post` block with its author, date and text, so it reads the same offline and in other Markdown apps. The card shows the saved post, and Show live post loads the real one. Nothing is requested from X while a note is open unless you turn on Load X posts automatically in the Notes appearance settings.

### Changed

- Settings opens where you left it: the last section and tab you looked at, until you quit. A link to a setting still opens that setting.
- A project opens with the sidebar just wide enough for seven view icons, and the sidebar comes back at that width each time you show it. When more views are turned on than fit, the last spot holds a More button with the rest, in the order you arranged them, and widening the sidebar brings them back onto the rail.
- File and folder icons now use the app's chart colours, one for each family of files, with a lightly tinted body. Folders and archives are amber, LaTeX, class and settings files blue, Typst green, Markdown and bibliographies purple, PDFs red, images and whiteboards pink, spreadsheets dark green, and code and slide decks orange. Files Oleafly doesn't recognise stay grey. If you'd rather read a file's type than its icon, switch to type badges in Settings > Appearance > Project: a short label such as TEX or PDF, in the same colour.
- PDF dark mode draws pages in your theme's colors instead of pure black. In the dark theme a page takes the theme's panel color and panel text color, so a theme like One Dark gets a page that matches it. Only the pages change now: the space around them, search highlights and messages keep the app's colors, and the light frame dark mode used to leave around each page is gone.

  ![results.tex beside the compiled PDF in dark mode, with pages in the dark theme's colors and the pulse plot in its own colors.](https://cdn.oleafly.com/images/changelog/0.4.13/pdf-dark-1024.webp)
- In PDF dark mode, photos, screenshots and other pictures on a page keep their own colors instead of turning into negatives. Text and charts drawn as lines and shapes still follow the dark page. A scanned page, which is one big picture, goes dark as before.
- You can pick the dark page and text colors under the PDF dark mode switch in Settings > Appearance > PDF Preview. They're in Theme customization too, so a theme file can set them as `pdf-dark-page` and `pdf-dark-text`, and the light and dark themes each keep their own pair. A light page with dark text gives you a tinted page, such as sepia, instead of an inverted one.
- The collaboration server copies its database to `<db>.before-upgrade` before it upgrades it.

### Fixed

- The HTML output of a Quarto or Markdown document shows in the preview again. Since 0.4.12 the panel stayed blank.
- Opening a project with the preview closed no longer stretches the sidebar across most of the window.
- Switching Import from Overleaf between list and grid no longer switches the Home library too. The import keeps its own choice, and its rows light up under the pointer.
- In the dark theme, every dialog has the same background as Settings. Import from Overleaf and the other dialogs were darker than the rest.
- Each file keeps its own view. Switching one file to Visual, Preview or Split no longer switches the next file you open.
- On a Mac, pressing End, Home, Page Up, Page Down or a function key could leave a box character in a note, the chat box or a text field. It doesn't anymore, and any that got in are removed before a message is sent.
- Pressing Escape in a dialog opened from Settings, such as Create skill or Add custom provider, closes that dialog and leaves Settings open.
- Search, filter, name and address fields stop autocorrecting and capitalizing what you type on a Mac.
- The editor's tab bar scrolls to the tab you open, and when tabs don't fit it fades at the edge instead of cutting a file name off.
- The Ask AI button for a selection on the first line sits below the line instead of covering the bar above the editor.
- Sync PDF on compiles works in the detached preview window. The window couldn't read or change the setting.
- Settings keeps one size when you switch to Appearance > Notes instead of growing wider.
- After you switch the app's language, the spelling dictionary shows its name in the new language straight away.
- The app log no longer grows without limit. Past 8 MB it moves to `app.log.1` and starts again, and lines written at the same moment stay on their own lines.
- Local images in Markdown's visual editor now resolve from the project again after the document is reopened. If an image is missing, its place says which file it looked for instead of staying blank, and an image outside the project says it isn't shown.
- In a narrow chat panel, the approval mode button no longer spills over the button next to it.
- A long model name in a dropdown ends in an ellipsis instead of pushing the dropdown out of its card. A model that a server lists by its file path, as llama.cpp does for a model started with `-m`, shows the file name instead of the whole path.
- When cloud sync left two versions of a note and you kept one, the other was
  deleted for good, although the dialog said it went to the Recycle Bin. It
  now goes to this computer's trash, so you can still get it back.
- New research project now offers Quarto and Calepin alongside LaTeX, Typst and Markdown. A Quarto project starts from a `main.qmd` that builds its PDF through Typst, so you don't need TeX installed. Names with `@`, `*` or `{{< >}}` also show up as typed in Markdown and Quarto titles. Before, an `@` became a citation, and in Quarto that could stop the build.
- On Windows with TeX Live, every latexmk build stopped before LaTeX ran, and the error card said the compiler stopped without naming a problem. Builds work again. Documents that use glossaries-extra with bib2gls, such as the novathesis template, now build as well, and when latexmk itself can't start, the card shows its message.
- On Windows, a command the assistant runs keeps its quoted arguments together, so `git commit -m "fix"` no longer splits into separate words. Reveal in Explorer works for a path with a comma in it, and an export from a folder whose name contains `;` finds its images.
- The built-in skills follow the Agent Skills naming rules, so tools such as Pi no longer warn about nine of them at startup. Those nine now show their short names in Settings, such as `oleafly-latex-build` for Build and fix.
- Existing installs now get the latest Build and fix skill and the slides and posters skill. Before, only a new install had the updated versions.
- A skill you create, add from a folder or record from a chat now gets a name other agents accept, made of lowercase letters, numbers and hyphens and matching its folder. Create skill shows that name under the field as you type. Oleafly links your skills into Claude Code, Codex and other agents on this computer, and they warn about or skip names like "Claim Checker", so a skill you made before this shows a note in Settings with a button that renames it.
- If you had already fixed a built-in skill's name by hand, it now takes the new version on its own. Before, it offered an update that warned it would discard your edits.
- `oleaflyc skills list` now says where each skill came from. It used to report every skill, built-in ones included, as your own.

### Security

- The collaboration server now sends email with lettre 0.11.24. Version 0.11.23 had six security advisories (RUSTSEC-2026-0560 to RUSTSEC-2026-0565). An attacker on the network could forge the mail server's replies over STARTTLS or an unencrypted connection, and a bare line break in a message let a sender inject SMTP commands. Mail to an address with a quoted local part could reach someone else, and a malformed reply or display name made the mail code panic or buffer a reply without limit.
- On a collaboration server, editors can no longer change another member's comment. Reactions must be an emoji, with at most 20 per person per message, and a mention list stops at 100 names.
- A log export without private details now also removes home folder paths, URL queries and tokens.

<details>
<summary>Thanks</summary>

- Teng Qin ([@palmtenor](https://github.com/palmtenor)) for #435, "feat: number LaTeX headings in the outline", #463, "test(collab): isolate live pump tests", and #469, "test: run Rust tests with `nextest`".
- Jianx ([@Jianxinnn](https://github.com/Jianxinnn)) for #493, "fix: resolve local images in Markdown visual editor".
- Marlon Luís de Col ([@marlondecol](https://github.com/marlondecol)) for #437, "Add built-in llama.cpp provider support".
- nahuelcostac ([@nahuelcostac](https://github.com/nahuelcostac)) for #458, "Add real-time co-editing with an online LaTeX service".
- ForbesHu ([@ForbesHu](https://github.com/ForbesHu)) for #466, "Support auto curly brackets for super- and sub-scripts".
- Xavier S. Zhou ([@Xiao0219](https://github.com/Xiao0219)) for #489, "PDF dark mode: pure-black inverted page is harsh, make it theme-aware (e.g. One Dark) or configurable".
- Andre Farias ([@andrefarias1](https://github.com/andrefarias1)) for #452, "Compile fails on Windows before LaTeX starts: injected latexmk Perl code breaks on `/^\\glossaryentry/` ("Unterminated \g... pattern in regex")".
- gangaveg88-png ([@gangaveg88-png](https://github.com/gangaveg88-png)) for #474, "Quarto engine not showing".
- Roberto Di Remigio Eikås ([@robertodr](https://github.com/robertodr)) for #488, "Bundled skill names violate Agent Skills naming rules and trigger Pi startup warnings".

</details>

## [0.4.12] - 2026-11-12

### Added

- Notes, a knowledge base for research notes, ships in this release as an
  experiment and is off until you turn it on in Settings > Experimentation.
  Each note is a Markdown file you own, edited in a rich editor with
  callouts, tables, charts, diagrams, math, notebooks, links and backlinks,
  tags, and tasks with due dates. Notes open as tabs you can split and dock,
  each tab with its own Back and Forward, and Notes Home lists them with
  search, tags, a task list and a calendar. A note can start from a template,
  live inside a project as `notes/<Title>.md`, be edited together through a
  collaboration server, and take suggestions from the assistant or a CLI
  agent that you accept or reject in place. Quick capture is a small floating
  window for a thought you want to keep, and Notes has its own Appearance tab
  in Settings with a live preview.
- A Markdown document can say what it is with `type:` in its front matter:
  `article`, `report` (or `thesis`), `book`, `slides`, `poster`, `letter` or
  `cv`. Slides build as 16:9 Beamer slides that the Present button can show, a
  poster is one beamerposter page with its title as the header, a letter is a
  KOMA letter built from `to`, `from`, `opening` and `closing`, and a report or
  book starts chapters at `#` headings. Your own front matter still wins, LaTeX
  and PowerPoint exports follow the type, and Document settings has a Document
  type field for it. The same works in `oleafly build`.

### Changed

- Windows and panels that load on demand open as soon as their code has
  loaded, and the ones you open by hand load in the background while the app
  is idle. Settings opens in about 90 ms the first time, down from about
  380 ms.
- With no TeX installed, the engine window puts Download and use TinyTeX
  first, marked Recommended, instead of a greyed-out Switch to pdfLaTeX
  button that looked broken. The Keep using Tectonic card and the compile
  failure heading now read as plain sentences, and the terminal setting is
  called Open folders in, because the terminal panel always uses the
  built-in terminal.

### Fixed

- Web pages built by Quarto, such as `format: html` and reveal.js decks, show
  in the preview pane instead of asking you to open a browser. The page runs in
  a sandboxed frame that cannot reach the app, and Open in browser is still in
  the preview toolbar.
- On macOS, pressing Left or Right at the start or end of a text field, such
  as a file name you are renaming in the explorer, added box characters. The
  webview typed the arrow key's hidden Apple code point as text. Every field in
  Oleafly now drops those code points (#445).
- After a research project was created, New project did nothing until Oleafly
  restarted. Setup tried to add the project's first research task while
  research tasks were still turned off, which they are on a fresh install.
  When that failed, the hidden setup dialog stayed open and blocked the next
  one. A research project now skips that task while research tasks are off, and
  setup always closes once the project opens.
- A latexmk project that includes files from five or more folders, such as
  `\include{Chapter1/chapter1}`, builds the first time. The first build used to
  stop at the fifth folder with "I can't write on file `Chapter5/chapter5.aux'",
  and only a second build worked. Oleafly now makes those folders in the build
  folder before latexmk starts, in the app and in `oleafly build`.
- Headings with a short title, such as `\section[Short]{Full title}`, show up
  in the document outline and `oleafly context`, fold in the editor, and are
  checked by Preflight and `oleafly check` (#425).
- On Windows, a Calepin code chunk with any non-ASCII text, such as
  `print("café")`, failed with a Python UnicodeEncodeError, and Quarto
  couldn't start a Python whose folder name has an accent or other non-ASCII
  character. Python wrote to them in the Windows code page; Oleafly now has it
  use UTF-8.
- On Windows, Quarto couldn't start the Python in a project's `.venv` and
  failed with "Failed to spawn … File not found", because Oleafly passed the
  path in the `\\?\` form.
- After you changed a Quarto document's `format:` from a PDF format to a web
  page, the preview kept the old PDF until you reopened the project. It now
  shows the page as soon as it's built.
- An HTML export of a Quarto document that also declares another format
  carried an "Other Formats" link to a file that doesn't exist.
- The "needs LaTeX" and missing-character hints for Quarto suggested
  `pdf-engine: tectonic` without saying it only runs when code is allowed in
  the project, so following them with code off ended in another error.
- `oleafly watch` reported a watcher error when a build wrote and renamed a
  temporary file inside the project. A file that disappears while the watcher
  scans no longer counts as an error.
- A long list, such as the template packs list, could crash the window with
  a React error when its rows kept changing size while it measured them. It
  now stops measuring after a few passes.

### Security

- Oleafly now bundles SQLite 3.54. Older SQLite could hand back stale memory
  when it opened a database next to a crafted `-wal` file
  (RUSTSEC-2026-0459), and online import opens databases the app didn't
  write, such as a browser's cookie store, which can come with a `-wal`
  file.

## [0.4.11] - 2026-11-07

### Thanks

- Matt Van Horn ([@mvanhorn](https://github.com/mvanhorn)): catching that tlmgr
  can refuse an install and still exit with a success code (#401).
- Teng Qin ([@palmtenor](https://github.com/palmtenor)): reported the clash
  between documents in one folder (#389), wrote the first fix and its tests
  (#395), and asked for a PDF in the project folder that stays up to date
  (#418).
- Jack Wu ([@a-green-hand-jack](https://github.com/a-green-hand-jack)): asked
  for Antigravity CLI as a built-in agent and worked out the catalog entry it
  needs (#402).
- zemelua ([@zemelua](https://github.com/zemelua)): traced the Typst failure on
  Windows to the file address Oleafly sends Tinymist, and proved it with a
  standalone run of the server (#414).
- Angelk90 ([@Angelk90](https://github.com/Angelk90)): tried the Intel build
  and reported Korean text missing from a PDF, a dead-end "latexmk was not
  found" error, a log you couldn't clear and no way to use iTerm, which led to
  the install, compile and export fixes in this release (#372).
- Masum ([@masumeee](https://github.com/masumeee)): asked for a way to turn
  off thinking for local models (#381).
- guangle cao ([@cgl-sd](https://github.com/cgl-sd)): reported that OpenCode
  failed as a custom provider and that agents at the end of the picker were out
  of reach, and asked for buttons to turn every model on or off (#385).
- Minyang Bao ([@CherryYang05](https://github.com/CherryYang05)): asked for a
  separate font for Chinese, Japanese and Korean text, and for downloaded font
  packs that work by name (#392, #393).
- MaverickJohn026 ([@MaverickJohn026](https://github.com/MaverickJohn026)):
  asked for download mirrors you can choose, and reported the managed TinyTeX
  refusing every package install (#396, #397).
- Marlon Luís de Col ([@marlondecol](https://github.com/marlondecol)): asked to
  use a TeX distribution installed in any folder (#416).

### Added

- The Save button in the PDF preview now opens a menu with a one-line "Sync PDF
  on compiles" toggle. With it on, a PDF named after your project title is
  refreshed in the project folder after each successful compile, whatever the
  source file is called. It's a normal project file, so cloud sync and
  checkpoints pick it up. If you rename the project, sync moves to a new file
  and the old one stays as it is. Oleafly won't overwrite a file it didn't make,
  fast compiles leave the PDF alone, and a shared project keeps this copy on
  your computer (#418).
- Save a PDF from any checkpoint without restoring the project. Open a
  checkpoint's files and choose Save PDF (#418).
- Antigravity CLI is now a built-in agent. Oleafly runs `agy acp` from your own
  install, and you sign in with your Google account through `agy acp --login`.
  Pick its Gemini model, thinking level and mode in the assistant. It needs agy
  1.5.0 or newer. With an older agy, Oleafly tells you to run `agy update`
  instead of failing to start. Research tasks stay off for it until a test run
  passes (#402).
- The Tools can use a connected CLI agent. Image to LaTeX, Image to Typst, the
  equation tools and scanned PDFs now list Claude Code, Codex and other
  connected agents, so they run on your own sign-in with no API key. Claude Code
  runs with its tools off and other agents in a read-only mode, and an agent
  with no such mode isn't listed (#306).
- Without an API key, Paper Review, inline edits, Fix with AI, template
  generation and the citation scan's ranking now use the CLI agent picked as
  the model for Tools. Ask AI, Generators and the selection menu hand off to
  the assistant you're using, and Oleafly's assistant passes them to a
  connected CLI agent when it has no provider (#306).
- The compile log has a Clear button, in the main window and the preview
  window (#372).
- Settings > Terminal can open folders in an external terminal: Terminal or
  iTerm on macOS, Windows Terminal, PowerShell or Command Prompt on Windows, and
  your desktop's terminal on Linux. The built-in terminal stays the default
  (#372).
- TinyTeX downloads can be cancelled, pick up where they stopped, and try a
  second source when GitHub fails. Settings > Engines shows which TeX
  distribution compiles, with an Update button when the managed TinyTeX is older
  than the one this version expects.
- Settings > Downloads has a Sources tab. By default downloads come from
  Oleafly's mirror and fall back to the original host. You can pick Original
  hosts instead, or put your own mirror in front of both, such as a university
  or lab copy. This covers TinyTeX, Typst and Tinymist, font packs and the
  Tectonic bundle, in the app and in `oleafly`. Every file is still checked
  against the checksum the app ships with, so a mirror can make a download
  faster but can't change it. The same tab sets the TeX package repository
  that tlmgr uses. The TinyTeX Oleafly installs uses the nearest CTAN mirror
  unless you set one (#396).
- TeX installed in a folder Oleafly doesn't look in can be used for compiles.
  In Settings > Engines > LaTeX, click Choose a TeX folder under Manage TeX
  distributions and pick the folder with latexmk in it or the TeX Live year
  folder above it (#416).
- Local models can skip thinking. For an Ollama or Lemonade model that thinks
  before it answers, the effort menu next to the model picker now has None. Pick
  it and the model answers without the thinking step, which is much faster on
  simple requests. Ollama models that always think, such as Qwen3 Thinking,
  don't offer None, since they would think anyway. A Lemonade provider added
  before this version needs one press of Refresh on its model list in
  Settings > AI (#381).
- Each provider's model list has Enable all and Disable all buttons. Turn off
  a long list in one click, then switch back on the few models you use (#385).
- A CJK font setting in Settings > Appearance > Editor sets the font for
  Chinese, Japanese and Korean characters. Latin text stays in the Editor font,
  so a coding font and PingFang SC or Microsoft YaHei work side by side. On
  macOS, PingFang now shows in the font lists (#392).
- Downloaded Lato, PT Sans and PT Serif now work by name. Typst projects find
  them the way they find the Typst font packs. For LaTeX, Add to project in
  Settings > Downloads copies a font into the project's fonts folder with a
  small .fontspec file, so `\setmainfont{PT Serif}` works without options, and
  the project still compiles on other computers (#393).

### Fixed

- A ready CLI agent no longer shows "Run claude auth login in your terminal,
  then reconnect" under Next step. That line was fixed text, so signing in could
  never clear it (#306).
- The agent check now spots a signed-out Claude Code, which it used to call
  ready because Claude Code opens a session before it checks the login (#306).
- Format document, go to definition, rename and the other Typst language
  features work on Windows. Oleafly passed the project folder to Tinymist in
  Windows' `\\?\` long-path form, which Tinymist can't read, so it crashed at
  startup. The fix covers folders on network shares and mapped drives too, and
  TexLab gets the same corrected addresses (#414).
- Errors and warnings from Tinymist now show up when the project's folder path
  has characters such as `&`, `+` or `@` in it. They reached Oleafly on every
  platform and were dropped.
- Typst errors and warnings follow your typing on Windows. Oleafly named the
  main document to Tinymist in the `\\?\` path form, which Tinymist took for a
  different file from the one open in the editor. It checked the saved copy
  instead, so a new error showed up only after the file was saved, and
  sometimes not at all.
- Typst errors that are already in a file show up when you open the project.
  If the project changed while Tinymist was still starting, Oleafly forgot it
  had asked for them and stayed waiting until your next edit.
- When a language server stops, the app log keeps the end of what it printed,
  so a crash report shows the reason.
- Fenced code in Markdown stays a code block in the visual editor. Typing in
  a block, or saving a file the editor had to rewrite, turned the fence into
  lines of inline code, which dropped the language and broke Mermaid diagrams.
  Blocks now open as code blocks, keep their whole info string and blank lines,
  and start from ``` as you type. Tab indents inside a block.
- Package installs work again on the TinyTeX that Oleafly manages. Its tlmgr
  falls behind the live repository within weeks of each release and then refuses
  every install, so Oleafly now updates tlmgr and repeats the install. On a
  system TeX Live or your own TinyTeX, the error keeps tlmgr's message and tells
  you to run `tlmgr update --self`, even when tlmgr exits with a success code
  (#397).
- A compile that loses text now tells you. TeX skips characters its font can't
  show and still reports success, so a Chinese, Japanese or Korean document
  could come out with its text gone. You now get a notice, the compile log lists
  the missing characters, and it gives a setup for each script using fonts
  already in the built-in engine. A project using CJKutf8 or CJK, which only
  work on pdfLaTeX, is offered that switch. `oleaflyc build` prints the same
  warning.
- A remote research run that had only just started could show as lost. The
  status check read the run's process file twice, and the file could appear
  between the two reads. It now reads the file once.
- Choosing pdfLaTeX, XeLaTeX or another latexmk compiler with no TeX installed
  now offers to install TinyTeX right there, when you switch and when you
  compile, instead of ending in an English-only error (#372).
- MiKTeX without Perl, a TeX install without latexmk, and a missing compiler or
  Biber are detected and named, with what to install. TeX and Perl are also found
  on your login shell's PATH and, on Windows, through the registry.
- Compiling again after a failed latexmk run really runs it again. It used to do
  nothing and lose the PDF and log, and after a package install it showed the
  old error.
- Missing font metrics, .fd, .bst and babel language files and TikZ libraries
  now get the install offer too. On Debian, Ubuntu and Fedora TeX Live, Oleafly
  no longer offers installs that can't work and points to apt or dnf instead.
  When the TeX Live repository moves to a new year, installs use the archive for
  your release.
- upLaTeX and pLaTeX on TinyTeX can install Japanese support from the error.
- On the built-in engine, `[T1]{fontenc}` documents keep their text, Times,
  Helvetica, Palatino and similar fonts use TeX Gyre instead of Latin Modern,
  `\pdfoutput=1` works, and a bundled font asked for by family name gets its
  file name in the error.
- First compiles download packages in bulk, and the time limit follows download
  progress instead of stopping at five minutes. A mirror failure falls back to
  the upstream bundle even with a warm cache, and offline compiles say which
  package needs a download.
- minted, glossaries, nomencl and makeindex output, a shipped .bbl, and .bib
  edits on the built-in engine now reach the PDF. A main file in a subfolder
  finds the files beside it.
- Markdown to PDF picks fonts for the scripts in your document, accepts SVG,
  GIF, WebP and other images, uses the bibliography you declared, and no longer
  fails a good compile because a log line contains "error".
- LaTeX exports keep their figures, Beamer frames become separate PowerPoint
  slides, EPUB shows math, and Markdown exports keep the title and author. When
  pandoc drops content, the export says so. Typst exports keep text inside
  layout elements and images in LaTeX, and PNG and SVG export works on Typst
  0.11.
- Export as PDF saves the PDF on screen and warns when it is stale. Export page
  as PNG uses the current page.
- Typst warns when characters show as placeholder boxes. Font pack downloads
  have timeouts and a second source, and a half-finished pack never joins a
  compile.
- Quarto no longer deletes a hand-written .tex, .typ or .log beside a notebook,
  and a notebook in a subfolder writes its output beside it. PDF output works on
  older TeX Live, and a missing Python, R or Jupyter says what to install.
- On Windows, TinyTeX installs on profiles with non-ASCII names, XeLaTeX finds
  its fonts, and installs retry when antivirus holds a file. On Linux, TinyTeX
  checks for Perl before the download, and TeX tools no longer inherit the
  AppImage's libraries.
- AI and MCP compiles return the reason when a compile is queued or fails, and a
  stuck figure compile can be stopped.
- Compile and export errors, including LaTeX error explanations, are
  translated.
- Papers kept side by side in one folder no longer clash (#389). A LaTeX file
  with its own `\documentclass` now counts as a separate document, along with
  the files it pulls in through `\input`, `\include` or `\subfile`. If
  `manuscript.tex` sits next to `manuscript_v1.tex` or a `latexdiff` output,
  its labels stop showing "defined 3 times", and theorems, glossary entries and
  macros behave the same way. Go to definition, find references, rename,
  completion, Preflight and `oleafly check` now stay inside the document you are
  working in, and the agent's project map judges each unresolved reference by
  its own document. A `\ref` to a label that only another document defines shows
  as undefined, which is what the compile says too.
  Files no document includes yet can still see every label, and a project with
  one document works as it did.
- `\input{intro.v2}` finds `intro.v2.tex`, and `\input{intro}` no longer reports
  two matches when `intro.md` sits beside `intro.tex`.
- `\lstinline{code}` written with braces no longer shows an unclosed command
  error, and labels or includes after it on the same line are read again.
- Renaming a macro that is redefined no longer writes the new name twice into
  the same spot.
- Renaming `\newtheorem{theorem}` or `\def\d` now changes the name, not the
  command around it, which used to turn `\newtheorem` into `\newlemma`.
- A rename can no longer overwrite a whole theorem environment with the new
  name while the language server is running.
- Renaming an environment or theorem now changes `\end{...}`, every
  `\renewenvironment` and `\RenewDocumentEnvironment` of that name, and a
  shared counter such as `\newtheorem{lem}[thm]{L}` along with it, from
  whichever of those places you start. Before, the rename left some of them
  behind and the document stopped compiling.
- `\vpageref`, `\vrefrange`, `\fullref`, `\Cpageref` and `\Cpagerefrange` now
  count as references, so renaming the label updates them. Spell check and the
  word count also skip the keys of `\fullref`, `\vrefrange` and
  `\vpagerefrange`.
- With the language server running, a theorem you use without a label no longer
  shows as defined twice, and Go to definition jumps straight to its
  `\newtheorem`.
- A `\label` or macro definition inside a comment or verbatim text no longer
  shows up as real when the language server is running.
- Grammar and spell checks no longer skip the rest of a line after
  `\lstinline*code*`.
- The outline now shows headings with the macros of the open document, not those
  of another revision in the folder.
- Include links, figures, the word count, the project map and `oleaflyc` now look
  for a file in the same order as the compile: the folder LaTeX runs in, then the
  project root. Before, a file of the same name next to the main document could
  open or count in place of the one that was compiled.
- `\input` shown in verbatim text no longer counts as an include, so the word
  count, the project map and file links leave that file out.
- `\input{café}` now finds a file whose name is stored in the other Unicode form,
  which macOS can do. Preflight no longer says it is missing, and the word count
  includes it.
- The word count now includes a file named from the project root inside a
  subfolder, such as `\input{chapters/two}` in `chapters/one.tex`. Before, those
  words were left out.
- Compile tagged and verify works on Windows. LuaLaTeX got the build folder in
  Windows' `\\?\` form, wrote the `.aux` through it and couldn't read it back,
  so every tagged compile stopped at `\end{document}` and said the PDF changed
  while Oleafly was reading it.
- A tagged compile that stops on a missing file, such as `tagpdf-base.sty` on
  TinyTeX, now offers to install it as a normal compile does, and runs the
  tagged compile again afterwards. This works in Tectonic projects too, since a
  tagged compile always uses the system LuaLaTeX.
- pdfLaTeX, XeLaTeX and LuaLaTeX compile with TinyTeX when your Windows user
  folder has a name such as `Jörg` or `张三`. latexmk got a garbled build folder
  and stopped with "Problem making path". It now gets the folder's short name,
  and a drive without short names gets a clear message instead.
- A CLI agent whose check finds it signed out now shows Signed out instead of
  Ready, and a CLI agent that starts no longer lists "Install it using the
  agent's instructions" as its next step.
- When no TeX distribution is found, the engine picker names only the ones for
  your system, instead of MacTeX on Windows or MiKTeX on macOS.
- Opening a folder with a single document Oleafly isn't sure about now says the
  folder has one document, not more than one.
- `oleafly check --json` names the project folder without Windows' `\\?\`
  prefix.
- biblatex projects compile on ARM64 Linux. ARM builds shipped a placeholder that
  always failed in place of Biber, so any biblatex project on the default engine
  stopped with no PDF. They now include a working Biber 2.17.
- The ARM64 Linux app and command line tool start on Debian 12 and Ubuntu 22.04.
  They used to install there and then stop at launch with `GLIBC_2.39 not found`.
- The Linux `.deb` and `.rpm` install next to your distribution's Pandoc. They
  used to refuse to install, or stop Pandoc from installing, because both claimed
  `/usr/bin/pandoc`. Oleafly's Tectonic, Pandoc and Typst now live in
  `/usr/libexec/oleafly`.
- Typst compiles in the x86_64 AppImage. Packaging damaged the bundled Typst, so
  it crashed as soon as it started.
- When Biber fails, the compile log says why. It used to show a general failure
  with the reason buried in the raw output. It now names a missing system library
  and suggests `\usepackage[backend=bibtex]{biblatex}` as a way to build without
  Biber. The `.rpm` also recommends the two libraries Biber needs on Fedora.
- Accessible export no longer breaks the build on the bundled engine. The
  `\DocumentMetadata` line it adds now sits inside a version check, so LaTeX
  older than November 2025 skips it and builds the document untagged. Before,
  the bundled engine stopped with an error, and TeX Live 2025 as first
  released wrote a PDF that claimed PDF/UA-2 with no tags. Preflight now says
  when a build skipped tagging and which LaTeX it ran.
- The managed TinyTeX install works on Windows again. Since 0.4.9 it stopped
  after the download with "TinyTeX archive member manifest does not match the
  reviewed release", although the downloaded archive was complete and
  correct. The check now reads member names exactly as the archive stores
  them.
- On Linux, the AppImage shows the Oleafly icon in the taskbar, dock and window
  list. On X11 desktops such as Cinnamon, the window icon was too large, so GTK
  dropped it. Wayland desktops such as GNOME only take an app's icon from the
  applications menu, so the AppImage now adds itself to that menu when it
  starts, unless an installed package or another tool already has. If you
  delete that entry, it stays deleted. The icon you pick under App icon in
  Settings > Appearance now changes the taskbar and menu icon on Linux too.
- On Linux, text in the PDF preview no longer gets orange and blue edges when
  the desktop uses subpixel font smoothing, such as Rgba antialiasing in
  Cinnamon. It made the text look as if it had no antialiasing. The preview now
  draws PDF text in grayscale whatever the desktop setting.
- OpenCode Go works as a custom provider. OpenCode Go refuses any request
  that has no session ID, so the tool check failed for every model on it and
  marked the model Blocked, even with a valid key. Oleafly now sends each
  chat's ID to OpenCode Zen and Go, and to no other provider. OpenCode models
  that need their reasoning sent back, like DeepSeek, Kimi and GLM, now get
  it, and models blocked this way get checked again (#385).
- The agent picker scrolls with a mouse wheel. When the assistant panel was
  too narrow for every agent, the ones past the edge, like a custom agent at
  the end, could only be reached with a trackpad. The selected agent now
  scrolls into view too (#385).

### Security

- Compiling with the bundled Tectonic engine could run code from the project,
  even with shell-escape off. Tectonic ran any `tectonic-biber` file it found in
  the project folder, and a document could reach Perl inside Biber through its
  bibliography settings. Tectonic now starts outside the project, and the Biber
  that Oleafly ships treats those settings as plain text. Biber also stops
  reading `biber.conf` during a compile.

## [0.4.10] - 2026-11-02

### Added

- Oleafly has a build for Intel Macs. Download the `x64` DMG from the release
  page. It comes with the same Tectonic, Biber, Pandoc, Typst and Tinymist as
  the Apple Silicon build, and other Typst versions, TexLab, Quarto and
  Calepin download for Intel Macs too.
- The Quarto article, Quarto slides and Calepin report templates have
  previews in the template gallery.
- The common custom AI providers (Qwen, Kimi, Zhipu, SiliconFlow and
  Volcengine Ark), Brave Search, Tavily and Mathpix show their own logos in
  Settings.
- Settings > Appearance > Editor has a Stay in Visual mode switch (#366).
  Turn it on, and jumping from the outline, a reference or a problem no
  longer drops you into Code while you work in Visual mode. LaTeX and Typst
  files open in Visual mode, and in a Markdown file the Visual editor scrolls
  to the heading or paragraph. The switch is off by default, so jumps still
  switch to Code unless you change it.

### Changed

- Release notes are open from the start, in the update window and in What's
  new. Every section of every release shows in full, however many changes it
  has. Before, a long section such as Fixed showed only a count until you
  clicked it, and What's new closed the releases you already had.
- Cloud sync's service cards put the logo above the name and description.
  After you disconnect, Last connected shows the service and the account in a
  badge.
- The Projects summary in Cloud sync counts a project as synced once it has
  uploaded, and says how many are not in your storage yet. The second
  "Syncing your projects" line is gone, because Sync now already shows a
  spinner.
- Storage usage and the Recycle Bin show their layout while they load, so the
  page doesn't jump when the numbers arrive.
- Citation search lists the sources that need no key first.
- The Grant permissions and Check again buttons for Cua Driver sit under the
  command instead of beside it.
- Zen Mode's label stays on one line in the layout menu.
- The compile menu greys out Calepin until it is installed, with an
  Install Calepin item that opens its settings.

### Fixed

- Calepin failed to install on macOS and Linux with "failed its integrity
  check". Its archives need 65 MiB of memory to unpack, and Oleafly allowed
  64 MiB.
- When Quarto can't run a document's Python code because Jupyter is missing,
  the log shows it as an error with the fix: install Jupyter, or turn code
  off. Quarto's setup hints now appear in your language.
- An image file that can't be decoded shows a message instead of a broken
  image.
- When Retry on a crashed panel crashes again, the panel offers to reload
  Oleafly.
- Oleafly no longer reports an image in a hidden folder, such as
  `#image(".typ-img/example.png")`, as missing when the file is there (#374).
  The file list still leaves hidden and generated folders out, but when a
  document names an image inside one, Oleafly looks for it on disk.
  `oleafly context` no longer lists it as missing either.

## [0.4.9] - 2026-10-31

### Added

- The interface speaks Vietnamese. Choose Tiếng Việt under
  Settings > General > Language, or leave the language on System default and
  Oleafly follows your computer. The collaboration server, the browser
  project page, the sign-in pages it serves and the file manager's
  Open with Oleafly action are translated as well.
- Cloud sync works with Google Drive and S3-compatible storage as well as
  Dropbox (#317). Choose one under Settings > Data storage > Cloud sync.
  Google Drive keeps your projects in an Oleafly folder in My Drive. Files you
  delete go to Google Drive's trash, and Oleafly checks Drive for changes from
  your other computers once a minute. For S3 you enter the endpoint, the
  bucket and your keys. Amazon S3, Google Cloud Storage with HMAC keys and
  MinIO all work. Before it connects, Oleafly tries a few writes in the
  bucket. A service that ignores conditional writes is turned down, because
  without them two computers syncing at once could overwrite each other. When
  two computers change the same file at the same moment, the one that syncs
  second keeps both versions.
- Storage usage has a bar of everything in the Oleafly data folder, split by
  what takes the space. Below it, each part has its size: documents and code,
  images, PDFs, Git history, build cache, the TeX distribution, tools Oleafly
  downloaded such as Typst and Quarto, AI agents, research tasks, checkpoints
  and the rest.
- Cut, Copy, Paste and Select all in the editor's right-click menu (#319).
  Formatting, inserting, and import and export each moved into a submenu, so
  the menu is much shorter. In Markdown files, type `/table` or `/equation`
  to insert one, as LaTeX and Typst files already allowed. The Ask AI popup
  also takes your own request next to the preset actions.
- Oleafly's MCP server is in the MCP Registry as `io.github.Oleafly/oleafly`.
  Each release carries `oleafly.mcpb`, which installs it in Claude Desktop
  when you open it. It runs the `oleafly` command the app installs, so you
  need the app with Settings > Integrations > Oleafly MCP turned on.
- A CLI agent that is still starting has a Cancel button.
- Suggesting mode for shared projects. Switch the editor from Editing to
  Suggesting and your edits become tracked changes: added text is
  highlighted, and deleted text stays visible, struck through. Owners and
  editors accept or reject each suggestion, or every suggestion in a file at
  once, and whoever suggested a change can withdraw it. The Comments pane
  lists suggestions next to the comments, and you can reply to one like a
  comment.
  AI edits and inserted citations made while suggesting become suggestions
  too. A compile or export with suggestions waiting tells you how many. One
  suggested deletion can be up to 20,000 characters. Delete more than that at
  once and the text comes back, with a note that says why.
- Reviewer and Commenter roles for shared projects. A reviewer comments and
  suggests changes, and every edit they make is a suggestion. A commenter
  reads and comments. Both can use the chat. You can give these roles to
  people you add, to guests and to the project's link. The server checks
  every change a reviewer or commenter sends, so an edit their role doesn't
  allow never reaches anyone.
- A chat for each shared project, in a Chat tab next to Comments. Everyone
  but viewers can post, people can delete their own messages, and the owner can
  clear the chat.
- History for shared projects, in the collaboration pane. It lists changes by
  time and person. Open any version to read it, compare two versions, restore
  one file or the whole project, or give a version a name such as "Sent to
  the reviewers". Owners and editors restore and name versions. Restoring the
  whole project brings back every file's text and the files deleted since.
  Renamed files keep their new names, figures and files added later stay as
  they are, and suggestions made after that version are dropped. A restore is
  a new change, so the text it replaces stays in the history.
- Add server now offers the Oleafly server as a one-click choice above the
  address field. Any other server's address still works as before.
- Co-authors can open a shared project in their browser when the
  collaboration server has browser access turned on. Without installing
  Oleafly, they can edit as their role allows, comment, handle suggestions,
  chat and read the latest PDF, and the project's web page gets an **Open in
  browser** button. Whoever runs the server turns it on with
  `OLEAFLY_WEB=true`, and the published server image already includes the
  browser app.
- After a successful compile of a shared project's main document, an owner's
  or editor's app uploads the PDF and its SyncTeX file to the server, at most
  once a minute, so people reading the project in a browser see the newest
  PDF and who compiled it. The uploaded SyncTeX file names files only by
  their place in the project. A build that read files you keep out of the
  shared project isn't uploaded.
- In the browser, click a word in the compiled PDF to open the source line
  it came from, or press Show in PDF (Ctrl+Shift+J, or Cmd+Shift+J on a Mac)
  to find the line you're on in the PDF. It works with the PDF and SyncTeX
  file the app uploads, whichever computer compiled them.
- Oleafly Server's `OLEAFLY_WEB_CONNECT_SRC` lists the other sites the
  browser app may connect to, by default `https://mirrors.oleafly.com`.
- Oleafly Server can let anyone sign up. With `OLEAFLY_OPEN_SIGNUP=true`,
  anyone who signs in with one of the server's sign-in options gets an
  account, and each account gets 100 MB of storage, 50 shared projects and
  300 uploads an hour. `OLEAFLY_ACCOUNT_STORAGE_MB`,
  `OLEAFLY_MAX_PROJECTS_PER_ACCOUNT` and `OLEAFLY_UPLOADS_PER_HOUR` change
  those limits, and also work without open sign-up. Compiled PDFs count
  toward storage but not toward uploads.
- Quarto and Calepin engines. Quarto turns `.qmd` and `.Rmd` documents into a
  PDF, a web page or slides, and Calepin runs the code in a Typst document
  and puts the results in the PDF. Oleafly uses the copy on your computer, or
  downloads a pinned, checksum-verified one from Settings > Engines when you
  ask. Code runs with your own R, Python or Julia, and only after you allow
  code for that project in the Compile menu. Until then Quarto shows the code
  without running it, and Calepin shows the results from its last run. New
  templates: Quarto article, Quarto slides and Calepin report. Quarto's
  working folders (`.quarto` and a document's `_files` folder) stay out of
  cloud sync, shared projects and checkpoints. Calepin's `.calepin` folder is
  shared and synced like any other, so co-authors who haven't allowed code
  still see its stored results.
- When a Typst document has Chinese, Japanese or Korean text that no font on
  this computer can show, Oleafly says so and offers to download the free
  font pack that covers it.
- **Add custom provider** in Settings > AI has presets for Qwen (DashScope),
  Kimi (Moonshot), Zhipu GLM, SiliconFlow and Volcengine Ark. Pick one and it
  fills in the name and base URL, so you only add your API key.
- **App icon**, a section below Theme customization in Settings > Appearance,
  offers eleven icons for the Dock or taskbar while Oleafly is open: classic,
  pastel, blue, light, prism, iridescent, ocean, mint, aurora, sunset and
  coral. Classic, the green quill, is still the default. The quill next to the
  Oleafly name and the one on the startup screen take on the colours of the
  icon you pick.
- Template authors can give their own Typst functions a form. Describe the
  arguments in `[tool.oleafly]` in a package's `typst.toml`, or in
  `oleafly-forms.toml` at the project root, and Visual mode shows each call as
  a card with labelled fields. Inside a paragraph, the call is a chip that
  opens the same fields. Changing a field rewrites only that argument. A field
  can hold text, Typst markup, a choice from a list, a number or an on/off
  switch. Mistakes in `oleafly-forms.toml`, or in the `typst.toml` of a
  package vendored into the project, show as markers when you open the file.

### Changed

- Document settings reads Typst strings the way Typst does: an unknown escape
  such as `\q`, or a `\u{..}` that names no character, stays as written.
- CLI agents are no longer marked beta.
- Errors from CLI agents, such as a disconnect, a timeout, a missing Node.js
  or a refused file request, now show in your interface language instead of
  English, with the agent's own last output kept as it was.
- DeepSeek thinks during assistant runs again. Oleafly now keeps each reply's
  reasoning and sends it back, which DeepSeek requires once tools are in use,
  and the effort menu offers Off, Low, High and Max for DeepSeek models.
  Chats saved before this change keep thinking off for tool runs.
- Cost estimates, budgets and research task spending limits count DeepSeek's
  peak rates, which are double the off-peak rates on weekdays from 01:00 to
  04:00 and 06:00 to 10:00 UTC.
- Agents started from the Dock, Finder or Start menu get the proxy settings,
  API keys and endpoints you set in your shell profile, such as
  `HTTPS_PROXY`, `ANTHROPIC_BASE_URL` or `DEEPSEEK_API_KEY`. A value Oleafly
  already has wins, keys are hidden in transcripts and errors, and traffic to
  Oleafly's own tool servers skips the proxy. Research tasks get the proxy
  settings but not the keys.
- Installing an agent bridge uses the registry, proxy and certificate
  settings from your `.npmrc`. An unreachable registry fails within about a
  minute and the message names it, and large bridges get 15 minutes to
  download.
- Claude Code's bridge is now 0.95.0.
- "Let agents use my Oleafly API keys" can send Claude Code through a
  DeepSeek or Z.ai key, using their Anthropic-compatible endpoints. Codex is
  only offered your OpenAI key, the only kind it accepts.
- Codex can use your own Codex CLI when it is at least as new as the one its
  bridge bundles, and starts in the mode you last picked.
- Oleafly loads less code when it starts. Settings, the tour guide, the
  diagram composer and most dialogs load the first time you open them. PDF
  page rendering loads when something first needs it, and KaTeX when you
  first open a LaTeX or Markdown file. Once you've finished the tours, the
  library screen loads about 2 MB less. Mermaid diagrams in chat use the
  app's KaTeX instead of bundling an older copy. Cloud sync only loads its
  background code on a computer connected to Dropbox, Google Drive or an S3
  bucket, or once you open Settings.
- GitLab, Codeberg, Gitea and Forgejo accounts show their real logos, GitLab's
  and Codeberg's in their own colours: in the add-account choices, in
  Settings, in the remote menu, in the publish dialog and beside each
  repository. The publish dialog's account picker moved to
  the bottom left, beside the button.
- In Settings, each Git hosting account keeps its actions on the right and
  signs out with an icon button. The server name shows only when it differs
  from the badge.
- Live collaboration is no longer an experiment and is always on. Settings >
  Collaboration is there from the start, and the switch under Settings >
  Experimentation is gone.
- With Oleafly in Chinese, DeepSeek is the suggested AI provider. It comes
  first in the provider list and is preselected until you set up a provider.
- Desktop apps is now called Computer Use. Its tab in Settings > Integrations
  has a cursor icon and comes after Oleafly MCP, and the app picker shows
  each app's icon.
- Computer Use doesn't ask before each action anymore. Agents still reach
  only the apps and websites you list, and when you turn Computer Use on,
  Oleafly first tells you that actions will run without asking. To approve
  each click, keystroke, page change and script, turn on Ask before each
  action in Settings > Integrations > Computer Use. If Computer Use was
  already on when you updated, Ask before each action stays on until you turn
  it off.
- Choosing Full access in the chat's approval menu applies right away,
  without a confirmation dialog.

### Fixed

- Scrolling the new project gallery after downloading a template from a pack
  no longer crashes the app (#359). If a dialog or panel does run into an
  error, only that part closes now and the details go to the log. Before, the
  whole window switched to the crash screen.
- PubMed ID lookups and PubMed literature search keep working when PubMed's
  summary service is down. Oleafly then gets the records from NCBI's
  citation exporter. Before, Add citation and `oleaflyc cite` said PubMed had
  no record for a real paper, and search showed no PubMed results.
- Computer Use works with Cua Driver 0.38, the version its installer gives
  you now. Oleafly refused to start every 0.38 driver, saying it wasn't
  running with Oleafly's limits, because 0.38 words that check's answer
  differently.
- Computer Use can find the windows of the apps you allowed again. Cua
  Driver 0.38 refuses to list every app or window, so agents saw nothing and
  were told the app wasn't allowed. Oleafly now finds the allowed apps that
  run and asks for their windows one app at a time.
- Computer Use only opens apps on your list. Cua Driver 0.38 opens any app
  it's asked to, so Oleafly now checks the app first.
- Clicks and typing in an allowed app work again. Cua Driver 0.38 refuses
  them unless the call names the app's process, and agents usually name only
  the window or element they saw, so you could approve an action and then
  watch it fail. Oleafly now adds the process the driver reported for that
  window.
- Websites in Computer Use work with Cua Driver 0.38. The driver now acts
  in a tab only after it binds the browser's window, and agents had no way
  to do that, so every page change was refused. Oleafly now connects to the
  browser it opened, fills in the tab on later calls and passes the page's
  text to the agent. A site that isn't on your list is turned down before
  you're asked.
- An agent on a model that reads only text, such as GLM-5.3, no longer
  fails when a tool returns a picture, for example a Computer Use
  screenshot. The provider turned the whole request down. Now the picture is
  left out and the model works from the text.
- More code editors can't be added to Computer Use, because they run code
  or commands without asking you: Sublime Text, BBEdit, Nova, Xcode,
  Antigravity, Kiro, MacVim and Emacs.
- Computer Use's setup is clearer. Settings asks for the macOS permissions
  only once Cua Driver is installed and new enough, says when Cua Driver
  hasn't checked them yet instead of "couldn't read", and shows the grant
  command to copy when no project is open. After you run a step in the
  terminal, Settings opens on Computer Use again, and the command in the
  terminal's confirmation wraps instead of running off the edge. A Cua Driver
  start that stops at its own permissions prompt says so.
- The Oleafly icon no longer looks bigger than other apps' icons in the Dock
  and Finder on macOS 15 and earlier. The bundled icon now leaves the margin
  macOS expects around an app icon.
- Deleting a file or folder in the file tree asks first again, and so do
  restoring an earlier chat checkpoint and replacing an equation or diagram
  file. The question never showed up in the app, so all of these went ahead
  without asking. That included the permanent delete on a system with no
  trash.
- CLI agents and research tasks keep your NO_PROXY list when you set only one
  spelling of it. On Linux and macOS the other spelling held only the local
  addresses, and agents that read it sent internal hosts through your proxy.
- In Typst document settings, clearing two values of one `#set` rule, or
  clearing one and setting another, could leave a broken rule such as
  `#set par(` without its closing parenthesis. Clearing a value on the line
  after a `//` comment, or in a rule written with its commas first, could
  break the rule too.
- In a Typst table cell, one bracket without its pair turned every bracket in
  the cell into plain text, and a cell that ended in `\` broke the table. A
  `$` without its pair, as in a price like `$5`, a `//` or `/*`, or a lone
  backtick broke the table too, and did the same to a figure caption. Now
  only what has no pair is escaped. No borders also works when the table's
  `stroke` value comes after a comment.
- In a Visual mode table cell, Ctrl+Z (Cmd+Z on macOS) undid the document
  instead of your typing in the cell, and Ctrl+B or Ctrl+I added bold or
  italic markup somewhere else in the text.
- Vendor packages skipped a package whose name has capital letters or other
  letters Typst allows, such as `@local/AcmeReport:1.0.0`.
- Custom providers that need no API key, such as a local Lemonade, LM Studio
  or llama.cpp server, stopped working after the first save. Oleafly lost the
  "no key needed" setting when it saved, so every request failed with "No API
  key is set". It now keeps the setting and repairs providers saved by
  earlier versions.
- With a key-less custom provider selected, the assistant showed "Connect a
  provider", and picking one of its models in the chat hid the message box.
- Adding a custom provider now fetches its model list first and tells you
  what went wrong if that fails, for example that the server isn't running or
  the key was refused. An address entered without /v1, like
  `http://localhost:13305`, is saved as `http://localhost:13305/v1` when that
  is where the models are. You can still add a provider that lists no models
  and type the model names yourself.
- The custom provider dialog turns down a base URL that has your key or a `?`
  in it, and tells you to put the key in the API key field (#344).
- When a custom provider had no models, requests went to another provider you
  had set up, which could be a cloud one, without any sign. Now the assistant
  says the provider needs a model.
- A model that took a while to load on its first request, or a server that
  was briefly unreachable, got marked as unable to use tools until you
  checked it again. Now only the model's actual answer decides that. Local
  and custom servers get two minutes to answer the check, and models that
  were blocked this way get checked again.
- A model that failed the tool check is still used for requests that need no
  tools. Before, Oleafly refused those too (#344).
- When you changed a custom provider's address, the dialog said the saved key
  would be sent to the new one, but Oleafly removed it. The dialog now says
  the key stays behind: enter it again, or leave it blank for a server that
  needs no key.
- Custom providers now appear in the inline edit model picker. Research tasks
  and the Tools converters work with custom providers that need no key, and
  Image to LaTeX works offline with one running on your computer.
- If a local server sends an error partway through a reply, Oleafly shows
  that error instead of "The connection closed".
- The single API key from early versions is no longer sent to a custom
  provider.
- A base URL pasted with /chat/completions or /models on the end is trimmed.
- Some local models, such as Bonsai-4B on Lemonade, write a tool call into
  the reply as plain text, like `{"name": "ping", "arguments": {}} </tool_call>`.
  Oleafly showed that text as the answer, and the tool check said the model
  couldn't use tools. It now runs a call written this way when the call names
  a tool Oleafly offered and has valid JSON arguments. Any other reply stays
  text. A reply that starts like a tool call appears once it is finished
  instead of word by word.
- DeepSeek Harness couldn't open a conversation and said "The agent
  disconnected." It prints a log line on its output while a session starts,
  and Oleafly closed the connection at the first line that wasn't a protocol
  message. Oleafly now skips such lines and shows them with the agent's other
  output if something goes wrong.
- DeepSeek Harness is found in its usual install folder on macOS and Windows
  when `dsh` isn't on your PATH, and a missing or rejected DeepSeek key now
  shows its sign-in steps.
- Pressing Enter or New conversation while an agent was starting launched a
  second copy and left the first one running. Messages sent during a start
  now wait for it.
- Hermes with no model provider set up said only "Internal error". Oleafly
  shows Hermes's own message and its setup steps. Picking a model no longer
  removes Oleafly's research tools from Hermes, a conversation from another
  Hermes profile says so when you reopen it, and Settings shows the installed
  Hermes version even when GitHub is slow or unreachable.
- Pi gave a blank reply when its model provider failed. Oleafly now shows
  the provider's error, and any agent that ends a turn without replying says
  so. Pi no longer shows two pickers with the same choices, and an older
  `pi-acp` on your PATH isn't used.
- Claude Code disconnected when it asked to write a file larger than about
  half a megabyte. The permission card now opens without the preview.
- Reopening a conversation that never got a message failed with Claude Code
  and DeepSeek Harness. It now starts again.
- After reconnecting, Codex went back to its default mode and model, and
  Claude Code to its default effort. Oleafly now restores the model, mode
  and effort the conversation had, and remembers the model you pick.
- Codex asked you to sign in when the real problem was its `config.toml` or
  a rejected key from another provider. Oleafly now shows Codex's own error
  or names the provider and its key variable. Failed Codex turns no longer
  look like normal replies.
- Claude Code users with their own API endpoint were told to sign in to
  Anthropic, and the account line read "Signed in with Not logged in".
- A CLI agent that crashed while starting, for example on a network
  timeout, asked you to sign in when its error output happened to contain a
  word like "OAuth" or "unauthorized", as file paths in a stack trace often
  do. Oleafly now shows the crash, and asks you to sign in only when the
  agent itself says so.
- Permission requests expired after two minutes. They now wait for you, and
  a request for a file outside the project is refused with a note naming it.
- A failed start left an empty conversation in History.
- Hermes couldn't reach Oleafly's research tools behind an HTTP proxy, and a
  stalled tool server could hold up a start for minutes.
- Agent errors on Windows set to a language without UTF-8 output came out
  garbled, Node.js warnings could hide the real error, and a timed-out start
  dropped the agent's last output.
- Some agent errors, such as asking you to trust the folder, showed as raw
  codes.
- On DeepSeek, a reply cut short when DeepSeek ran out of capacity now
  retries or shows an error, and long tool calls are no longer cut off at
  about 8,000 tokens. DeepSeek Flash is treated as reading images.
- When the assistant's request times out, the provider has a server error,
  the request is turned down or the reply comes back empty, the error now
  tells you what to try next. This works with every provider (#338).
- When Tectonic crashed while looking for a font that isn't installed, the
  build failed with nothing in the error list, and only the last line of the
  log said the compiler had crashed. Tectonic 0.17 does this on some
  documents instead of reporting the missing font. The error list now names
  the font and the line Tectonic had reached, and suggests installing the
  font or switching to XeLaTeX or LuaLaTeX. Other compiler crashes show an error
  too, in the app and from the `oleafly` command.
- The assistant saw only the start of a long command's output, without the
  exit code, and missed the error at the end. It now gets the exit code and
  the start and end of the output, and an error printed after a long log is
  kept.
- Open files in a library project reload when a terminal, an agent or
  another app changes them, as files in an opened folder already did. If you
  have unsaved edits, a bar above the editor lets you compare both versions,
  keep yours, or reload. When a save stops because the file changed on disk,
  you get the same bar instead of a separate message (#339).
- Some PDFs showed pages with images or text missing, or with colours a
  little off, because Oleafly didn't ship the extra files the PDF viewer
  needs for them. It now includes the standard fonts for PDFs that don't
  embed their own, decoders for the JPEG 2000 and JBIG2 images common in
  scans, the character maps some Chinese, Japanese and Korean fonts rely on,
  and the CMYK colour profile. The preview, presentation mode, PDF to
  LaTeX and PDFs you attach in the assistant all use them.
- On macOS and Windows, when `\input` spelled a file's name with other
  capitals than the file has, such as `\input{Chapters/Intro}` for
  `chapters/intro.tex`, Show in PDF and clicks in the PDF did nothing for
  that file, and its compile errors weren't marked in the editor. Oleafly now
  falls back to a match that ignores case when only one file fits.
- A Typst equation preview that failed for a reason outside the equation,
  such as a render that timed out during a long compile, kept showing that
  error until you changed the equation. It now tries again the next time the
  equation is drawn.
- App font size in Settings > Appearance now also sizes the editor's search
  bar buttons, the cards that open when you point at a label or command, and
  the Visual mode table's toolbar and dialogs. Their text used to stay the
  same size.
- In the Linux AppImage, the programs a build starts, such as a TeX Live
  installed on your system or Pandoc, still inherited the AppImage's
  library paths, which Git and the terminal stopped doing in 0.4.8. They now
  start without them.
- If getting Pandoc ready for a Markdown build failed after you had already
  switched to another project, that project's preview showed the Pandoc
  error instead of its own build.
- Disconnecting cloud sync during a long sync and then connecting another
  account within a few minutes could let the old sync keep going. It could
  bring back files you had deleted and add conflict copies, which the new
  account then uploaded, and an error from it could mark the new account as
  disconnected. Connecting now stops a running sync first, and a sync stops
  when the account changes.
- Clicking Apply again in a research task's details while its changes were
  being applied started a second apply. It now applies once.

### Security

- Updated zip, the library that reads and writes ZIP files, from 4.6.1 to
  9.1.3. Oleafly unpacks ZIP files you import and ones it downloads, such as
  TinyTeX, language servers, agent bridges and projects from an online LaTeX
  service. The update fixes several GitHub security advisories in zip. One is
  critical: zip could read an archive differently from other ZIP tools.
  Another, rated high, is about where a symbolic link in an archive points.
  The updater, tauri-plugin-updater, moved from 2.11.0 to 2.14.1 so it uses
  the new zip as well.
- Math in the assistant's replies now uses only KaTeX 0.18.7, the version the
  rest of the app uses. A Markdown math package still brought in KaTeX
  0.16.47, which has a security advisory (GHSA-238p-pmpm-9mq7).
- Updated zstd, the compression library behind file history and the file
  snapshots taken during agent turns, from 0.13.3 to 0.14.3. It fixes four
  security advisories in how zstd handles memory (RUSTSEC-2026-0391,
  RUSTSEC-2026-0398, RUSTSEC-2026-0403 and RUSTSEC-2026-0410).
- Updated pulldown-cmark, the Markdown parser behind spelling and grammar in
  `oleafly lint`, from 0.13.4 to 0.13.5 (#348). It fixes a security advisory
  where a small Markdown file with crafted wiki links could use up all
  memory (RUSTSEC-2026-0414).
- Saving an MCP server that runs a program on this computer asks first, in a
  system dialog that shows the command and names any environment variables
  it sets. It asks again when you change the program, its arguments or its
  environment. If you say no, the server isn't saved (#336).
- Each Oleafly window can only use the app commands it needs, and web pages
  shown inside Oleafly can use none. Exports, imports, checkpoint archives,
  skills, templates and other files outside a project only work with a file
  or folder you picked in a file dialog, or on Linux one you just dropped on
  the window. Saved connector keys, such as an alphaXiv key, no longer reach
  the app window (#336).
- With code off, Quarto reads all of a document's settings before it builds:
  every YAML block, `_quarto.yml`, `_metadata.yml` and any metadata files
  they name. If anything there could run a program, such as a Lua filter, a
  pre- or post-render script, an unusual PDF engine, an engine option like
  `-shell-escape` or a shortcode Quarto doesn't ship, Oleafly doesn't build
  and asks you to allow code. Inline R anywhere in the document or the files
  it includes counts as code too. Included files and metadata files must be
  inside the project.
- Oleafly Server checks comments and chat messages from reviewers and
  commenters whatever app they use, not only in the browser. They can add
  comments, replies and messages and change or delete their own, but they
  can't delete other people's or clear the chat.
- On a server that runs over https without a path prefix, the browser app's
  session cookie is now `__Host-oleafly_web`, so a site on another subdomain
  can't slip in a session of its own. If you already used the browser app on
  such a server, you sign in again once. Behind a path prefix, a browser that
  sends two different session cookies is treated as signed out.
- A browser app session closes its open connection the moment it expires,
  and the page asks you to sign in again.

## [0.4.8] - 2026-10-25

### Added

- The `oleafly` command. It builds, checks and inspects your projects from a
  terminal with the same compilers, settings and folders as the app, and
  every command can print one JSON result with stable error and exit codes
  for scripts and coding agents. Commands cover builds and watching, the
  project's map (`oleafly context`), word counts, exports and conversions,
  citations and bibliography cleanup, Typst versions, templates, the app's
  checkpoints and settings. Turn it on under Settings > General > Terminal
  command. On Windows, Install copies it into your user folder and adds it to
  your PATH. If an `oleafly` that Oleafly didn't make is already there,
  Replace it puts this copy in its place once you confirm. Oleafly's own
  terminal and the agents it starts have it on their PATH.
- `oleafly mcp`, an MCP server for Claude Code, Claude Desktop, Codex, Cursor
  and Gemini CLI. It needs no URL, token or Node.js. With the app open it
  passes calls to the app, with your approval rules; on its own it offers
  read tools and compiling. `oleafly mcp config --client NAME` prints or
  writes the setup. The bundled `oleafly-cli` skill teaches agents the
  commands.
- `oleafly check` runs Preflight from a terminal or CI, and `oleafly lint`
  runs the LaTeX, BibTeX, spelling and grammar checks. Both print people's
  text, JSON or SARIF for code scanning, and `--exit-code` fails a CI job on
  findings.
- `oleafly auth`, `oleafly remote` and `oleafly server`. Sign in to an
  online LaTeX service, download projects, and keep a folder in two-way sync
  through the service's Git bridge, with the same merge as the app and a
  marked-up latexdiff PDF of your changes. Sign the command line in to an
  Oleafly server as its own device to manage sharing and members and to read
  and write comments. Sign-ins live in the encrypted store the app uses.
- `oleafly ask` and `oleafly agent run` run the Oleafly agent on a project
  without opening the app. The agent can always read; `--allow` adds writing,
  commands or network access. Changes go to a review folder first, and
  `oleafly agent apply` writes them into the project.
- Research tasks are experimental in this release and off for everyone.
  Settings > Experimentation has the switch, with a warning next to it: runs
  can stall, fail or leave changes you have to sort out by hand, so turn them
  on at your own risk. Turning it on adds the Research tab and the Research
  section in Settings. While it is off, Files has no Task outputs, the
  assistant and outside agents get no task tools, and nothing moves to the
  background helper; turning it off again stops every running task. The
  assistant, the `oleafly` command and CLI agents do not depend on the
  switch.
- Research tasks that keep going after you quit. Mark a task Keep running
  when Oleafly is closed, and a small helper takes it over when you quit,
  experiment runs included. Approvals wait for you with a notification, and
  the app takes the task back when you open it. Settings > Research >
  Background tasks turns this off, can start the helper when you sign in,
  and shows, stops and logs it. Task details show In background or Moving
  back, and Show earlier activity loads what a task did before it moved.
  `oleafly daemon run`, `status` and `stop` work with the helper from a
  terminal.
- Research task briefs: a goal, success criteria, scope, a main metric and a
  budget for time, cost and runs. With Review the plan first, the agent
  writes `plan.md` and waits for your approval. Each task keeps a research
  record (plan, ledger, sources, hand-off and report) that comes back with its
  review and applies without a preview, long jobs run as runs
  with logs and metrics, and the Progress tab shows runs, the ledger and the
  budget. When a task finishes, Oleafly checks that the project builds, new
  references resolve, cited numbers match their runs and new figures are
  used. Tasks can start at a set time, and Resume continues where a task
  stopped.
- Remote compute for research tasks. Add SSH machines and Slurm clusters, or
  Cua Spaces, under Settings > Research > Compute, and send a task's runs
  there. Oleafly checks host keys, and Forget host key works for machines
  from your SSH config too. It reads your SSH config without changing it and
  never stores passwords or keys. Runs choose a profile: Analysis by
  default, or Training with GPUs and longer time limits.
- A Windows sandbox for research tasks, in beta and off by default. Commands
  run in an AppContainer that reaches only the task's files and the folders
  you allow. With it on, CLI agents can run as tasks on Windows too.
- Desktop apps. Agents can use the desktop programs and websites you allow,
  such as a journal's submission form or a statistics package, through Cua
  Driver, which you install yourself. Oleafly asks before each action unless
  you allow that kind of action for the chat, session or task, and your own
  signed-in browser and scripts always ask. Common browsers, terminals, code
  editors and password managers can't be added as apps. For a browser, add
  the websites instead. Set it up under Settings > Integrations > Desktop
  apps.
- Web search and page reading in the assistant. Turn on Web in the composer.
  Recent Claude and OpenAI models use their provider's search; other models
  search with a Brave, Tavily or Serper key you add in Settings.
- Effort for the built-in assistant and CLI agents, from no reasoning to the
  model's maximum, and a usage meter that shows the context used, tokens and
  cost of the conversation, with your provider's remaining credit where it
  reports one.
- Files, PDFs and images in the assistant, by attaching them, pasting or
  dragging them into the composer (#305). PDFs send their text (up to 100
  pages) and page images where the model reads images.
- CLI agents: saved conversations with dates, search, rename and delete,
  exported as Markdown or JSON (#142); Hermes (#140), also on a remote
  machine; routing an agent's model calls through a key you pick; sign-in
  from Oleafly's terminal; the shared composer with attachments, effort and
  usage; text you select in the editor goes with your next message as a
  quote; and version 2 of the Agent Client Protocol, as an experiment.
- Git hosting beyond GitHub (#296). Sign in to GitLab, Gitea, Forgejo,
  Codeberg and servers you run yourself, with an access token or, on
  github.com, a code in your browser. Publish to any connected account, link
  a project to any repository by its address, import from an account or clone
  by address, and use your organization's certificate authority. Push and
  pull explain SSH and credential problems in plain words.
- A model for Tools (#306). Image to LaTeX, equation images and scanned PDFs
  can use any model you've set up, a local Ollama model by default, or
  Mathpix with your own keys. A hosted choice says where your files go, and
  long scans show the page count and estimated cost before they start.
- Terminal settings: the shell (PowerShell 7, Windows PowerShell, Command
  Prompt, Git Bash, WSL or a custom path on Windows), scrollback, copy on
  select, what Shift+Enter sends and Option as Meta on macOS. Find in the
  terminal (Ctrl+Shift+F on Windows and Linux, so Ctrl+F still reaches the
  shell), a dot on a hidden tab when its program rings the bell, tab titles
  from programs, Open in terminal from the file tree, dragging files in to
  type their paths, and shortcuts for new, close, next and previous terminal.
- Dropping a file from the Files panel into a document now inserts a link to
  it, written the way that language writes links: `[name](<path>)` in
  Markdown, `#link("path")[name]` in Typst and `\href{path}{name}` in LaTeX,
  relative to the open document. Dropping into an existing `\input{…}` or
  `](…)` still inserts just the path. (#315)
- Ctrl+Space completes project files inside Markdown and Typst links and in
  LaTeX `\href{`. The Files panel has **Copy link** and **Insert link**, and
  the command palette has **Insert link to file**. (#315)
- Cmd+click (Ctrl+click on Windows and Linux) on a link to a project file
  opens that file in Oleafly, in Visual mode and in LaTeX, Typst and Markdown
  source. (#316)

### Changed

- The handles between the sidebar, the editor and the preview show their
  grip only while you point at them or drag them.

- With an Anthropic key, the default model is now Claude Opus 5.5, and the
  model list has Claude Sonnet 5.5, Claude Haiku 5.5 and Claude Fable 5.1.
  Opus 5.5 costs $4 per million input tokens and $20 per million output
  tokens. Opus 5 costs $5 and $25.
- The other providers' model lists follow their current lineups too. OpenAI
  starts on GPT-6.1 Sol, with GPT-6 Astra and GPT-6 Luna. Google starts on
  Gemini 3.8 Flash and adds Gemini 4 Argon. DeepSeek starts on DeepSeek
  Flash, xAI on Grok 4.7 and OpenRouter on GPT-6 Luna. Z.AI lists GLM-5.3 and
  GLM-5.3 Flash, the two models the GLM Coding Plan serves, and Mistral adds
  Mistral Medium.
- Models their providers retired are gone from the lists: Magistral on
  Mistral, the older GLM models, and Llama 3.3 70B on Groq, which Groq shut
  down for free and developer accounts. A model you already picked stays
  selected, on any provider.
- Usage and budget estimates price the new models. Context size, image
  support and prices in the model list come from a fresh copy of the
  models.dev data.
- Cloud sync asks Dropbox for the four permissions it uses and no others, and
  the docs list them. (#317)
- The default LaTeX engine is now set on each computer and no longer syncs, so
  a computer without a TeX installation keeps Tectonic. (#317)
- Cloud sync leaves out `.venv` and `__pycache__` folders. A build file you
  track in Git, such as a log of results, is now backed up. (#317)

- The assistant's composer grows with your message and keeps a draft per
  chat, with your earlier messages a key press away (#304). Editing an
  earlier message starts a new chat from there and keeps the old one in
  History.
- Oleafly's terminal sends keys to the shell. Ctrl+C, Ctrl+R, Ctrl+W and
  the other shell keys reach the program running in it, while Toggle
  terminal, the command palette, Settings and the terminal tab shortcuts
  still work. Closing a busy terminal, the project or the app asks first.
- Terminals pace large output, so a long compile log keeps the window
  responsive, and tabs you aren't looking at keep all of their output.
- Research tasks ask before each command when you set them to, and the
  requests wait in the Research tab for up to a day.
- Tools no longer depend on the assistant's provider, and the editor
  toolbar's image button uses the model for Tools. If you haven't picked one
  and no local model can read the image, it still uses the assistant's model,
  as before.
- Updates and both Windows installers, the `.exe` and the `.msi`, stop the
  background helper before they replace Oleafly.
- A few `oleafly` changes that scripts may notice. Lines that started with
  `note:` now start with `warning:`, and each warning in `--json` output has
  a code. A failed build now keeps the last good PDF instead of deleting it,
  so check the exit code or `ok`. Markdown builds need Pandoc 2.19 or later; the
  copy that comes with Oleafly is newer. A main document with `&`, `%`, `#` or `$` in its name is
  refused, as the app refuses it. In `--json` output, `build.log` holds the
  last 16 KiB of the log unless you pass `--log full`. In a folder the app
  opened in place, builds go to the app's build folder for it
  (`~/.oleafly/linked/<id>/build`) instead of `.oleafly/build` inside the
  folder, and `oleafly project info` shows that folder.
- Forks that use their own GitHub OAuth app set its client ID with
  `OLEAFLY_DESKTOP_GITHUB_CLIENT_ID` at build time. The old
  `VITE_GITHUB_CLIENT_ID` still works.
- The model picker opens at the model you're using. Each provider's current
  models come first, under their proper names: GLM-5.3 rather than glm-5.3.
- In a narrow assistant panel, the approval mode shows as its icon, with the
  mode's name in the tooltip, instead of a label cut off after a few letters.
- The Web button gets a dot when the model can't search the web without a
  search key, and the notice under the reply has an Add a search key button
  that opens Settings.

### Removed

- The in-app browser and its settings. Desktop apps lets agents use the
  websites you allow in your own browser, the assistant can search and read
  pages, and links open in your default browser. Cookie copy for online LaTeX
  sign-in stays.

### Fixed

- Paper review stopped with an error on Claude Opus 5 and the newer Claude
  models, because they reject the temperature setting it sent. Citation
  suggestions on those models fell back to keyword scores for the same
  reason, without saying so. OpenAI's GPT-5 and GPT-6 models refuse the
  setting as well. Oleafly now leaves it out for every model that rejects or
  ignores it, Gemini 3 and later included.
- On DeepSeek, the assistant could stop with an error after its first tool
  call. DeepSeek's thinking mode expects the reasoning from every earlier turn
  to be sent back, and Oleafly doesn't keep it. Assistant runs on DeepSeek now
  switch thinking off.
- Long assistant chats and research tasks stopped with "agent message count
  exceeded its safety limit" after 128 messages. At that point Oleafly should
  summarize the older messages and carry on, but the request for the summary
  contained all of them and hit the same limit. The summary now covers the
  newest messages that fit.
- Oleafly treated many models that read images as text-only, among them
  Claude Opus 5 and every newer Claude, GPT-6, Grok 4, Mistral Large and
  DeepSeek Flash. The assistant never got the rendered PDF pages and figure
  previews it asks for to check its work, and Refine with AI and Image to
  LaTeX were unavailable. Oleafly now also checks the model details from the
  provider's list, so any model listed with image input gets images.
- PDF to LaTeX transcribed the wrong pages of a scanned PDF when you picked
  a page range.
- Preflight's checks for fonts that aren't embedded in the PDF and for files
  attached to it never found anything. Both work now, in the app and in
  `oleafly check`, and the attachment check also finds files attached to a
  page, as `\attachfile` adds them.
- Importing a Git repository left out the files it marks `export-ignore`,
  and the next commit deleted them from the repository. Tracked files the
  import leaves out on purpose, such as `.DS_Store`, no longer turn into
  deletions when you stage everything. A repository that changed during an
  import could also get its files from one commit and its history from
  another.
- Copying your sign-in from a browser didn't sign you in to an online LaTeX
  service. It now does, without opening a window.
- When you linked a project to an online LaTeX service, Oleafly kept a copy
  of each file the online version replaced, and stopping the sync deleted
  those copies. They're now saved in Oleafly's data folder, and Oleafly
  tells you where.
- The sync copy of a project linked to an online LaTeX service grew with
  every sync. It's now tidied after a sync, at most once a day.
- Deleting a project for good from the Recycle Bin left its assistant chats
  on disk and in chat search. They're now deleted with it.
- Switching to another project while the assistant was replying could lose
  the part of the reply it had already written. Oleafly now keeps it.
- The assistant's reply ran its sentences together where it stopped to use a
  tool, as in "first.Got it". Each step now starts a new paragraph.
- A diff of a file that gained a lot of text, such as a section a task or an
  agent wrote, showed the whole file as removed and then added. Diffs now
  show only the lines that changed.
- A citation added by its DOI went into the bibliography as one long line,
  and its page range used a dash that LaTeX fonts can't print. It's now one
  field per line, with `--` between the pages.
- A PNG with a transparent background, like an equation or a page exported
  as an image, reached the model with that background turned black, and the
  model made up what it couldn't read. Images in the chat and in Image to
  LaTeX now go to the model on white. The file you attached isn't changed.
- Spelling flagged Eq, Fig and Sec before a reference, and the word
  selectable. The app and `oleafly lint` accept them now.
- On macOS and Linux, each Show in folder left a finished process behind
  until you quit Oleafly. It now goes away as soon as it finishes.
- Review in Files > Task outputs did nothing. It now opens the task in the
  Research tab.
- Task details showed only a long task's first 100 entries, with newer ones
  appended after an unmarked gap. They now open on the newest activity, and
  Load more shows older entries.
- A CLI agent conversation could hang while starting on Linux when an
  environment variable wasn't valid UTF-8.
- Clicking a word in the PDF selects that word in the source, even when it
  appears more than once on the line. Before, Oleafly picked the first one.
  (#314)
- LaTeX jumps between the PDF and the source land on the right word and line.
  The first word of a source line no longer jumps to the line above, a
  paragraph written as one long line highlights the typeset line the cursor
  is on, LuaLaTeX headings stay in their chapter file, accents typed as TeX
  commands match, and rotated pages work. On 26,000 test clicks, exact words
  went from 95.7% to 99.9%, and right lines from the source went from 28% to
  99.9%. (#314)
- Typst jumps work word to word too. From the source, the highlight is on the
  line with the word under the cursor instead of the start of its paragraph,
  and a click in the PDF selects the word clicked.
- Links to project files stay relative paths however you make them: pasted
  from the preview, typed in the link field, dragged in or copied with Copy
  Link. Before, Windows saved them as `http://tauri.localhost/…`, macOS and
  Linux dropped them, and clicking one in Visual mode opened a dead browser
  page. Links already saved the old way open the right file in the preview.
  (#316)
- Images whose names have spaces or non-Latin letters keep readable paths
  after an edit in Visual mode, and two images on their own lines no longer
  merge onto one line. (#316)
- In the Linux AppImage, Git push, pull and fetch failed on recent
  distributions such as CachyOS and Arch with a missing nghttp2 symbol, and
  Python didn't start from the built-in terminal. Programs Oleafly starts no
  longer inherit the AppImage's library paths.
- Cloud sync fixes (#317):
  - Large files never finished uploading on slow connections.
  - Renaming a file while its new name couldn't upload, for example with
    Dropbox full, deleted the old name on your other computers.
  - When files disappeared from a project's record in Dropbox, for example
    after a restore, Oleafly deleted them on this computer too. It now pauses
    and asks, with **Put them back in Dropbox** and **Delete here too**.
  - A `project.json` from another computer that this version can't open no
    longer replaces the one here.
  - When a conflict copy couldn't upload, the other computer's version was
    replaced anyway. Conflict copies are now named after the computer that
    wrote that version.
  - Editing the same AI persona on two computers made every computer drop
    all personas. Personas now merge one at a time.
  - A `project.json` this version can't read no longer makes excluded
    folders upload.
  - An upload whose reply got lost, or that Dropbox turned away for too many
    writes, started over from the beginning or stopped the sync.
  - Turning off sync on this computer now stops a sync that's running.
    Disconnecting tells you when Dropbox couldn't be reached to end
    Oleafly's access, and the browser says you're connected only once
    connecting has finished.
  - A damaged sync record no longer stops sync for good, a file another
    program has open on Windows is tried again within minutes, and the first
    backup of a large project no longer holds up saving.
  - A project trusted to run shell commands asks again once files arrive
    from Dropbox, as after a Git pull, and sync waits while a Git command is
    changing the project's files.

## [0.4.7] - 2026-10-18

### Thanks

Many thanks to the people who tested early builds, told us what broke and
checked our fixes. 💚

- Saran Bodda ([@ssbodda-powern](https://github.com/ssbodda-powern)): live
  collaboration testing, import and sync for online LaTeX accounts, Zen mode
  (#255), settings export (#278), search scrolling (#270) and figure warnings
  (#269).
- Wahid Mounir ([@wahidmounir](https://github.com/wahidmounir)): the original
  request for real-time collaboration (#98).
- [@Fxde42](https://github.com/Fxde42): templates of your own (#285).
- [@Fravoj3](https://github.com/Fravoj3): typing performance on large projects
  (#248) and drag and drop on Linux (#247).
- [@wangtao11987](https://github.com/wangtao11987): PDF jump accuracy (#234).
- [@multics](https://github.com/multics): IEEE template author groups (#170),
  the first code contribution from outside the project.

<details>
<summary>Details</summary>

- Saran Bodda tested live collaboration before release and asked for the
  online account import and sync that ship in this release. Their report of a
  sync error in the release candidate traced it to the service's Git bridge
  using `main` instead of `master` for many projects. Saran also reported the
  issues behind settings export and import (#278), centered search matches
  (#270) and the figure and alt text warnings (#269). In 0.4.6, their reports
  led to Zen mode (#255), the Mac Settings shortcut (#256), editor fonts and
  line height (#257), sharper PDFs on high-resolution screens (#258) and a
  working default compiler setting (#259).
- Wahid Mounir asked for local-first real-time collaboration in August (#98),
  which ships in this release as an experiment. Wahid also contributed the
  Arabic README (#93), asked for pluggable research agents (#84) and automatic
  AI model lists (#82), suggested SwiftLaTeX for Visual mode (#97) and a
  layout with saved workspace preferences (#177), and reported issues with
  undo after compiling (#101), the diagram composer (#108) and Gemini (#81).
- Fxde42 asked to import templates from a computer or an online account
  (#285), now available as Templates of your own.
- Fravoj3 verified the 0.4.5 typing performance fix (#248) on a 249,623-word
  project and found that hiding the PDF preview removed the lag that remained
  at that size. Fravoj3 also verified the Linux drag and drop fix (#247) and
  asked for paths to update when files move, added in 0.4.6 (#254).
- wangtao11987 reported PDF jump positions (#234), fixed in 0.4.4.
- multics fixed the author groups in the IEEE Research Paper template (#170)
  in 0.4.4.

</details>

### Added

- Live collaboration, as an experiment. Turn it on under
  Settings > Experimentation, share a project to an Oleafly Server, and edit
  it with your coauthors in real time. You see each person's cursor and
  selection and who's online. The People and Activity pane shows what changed
  while you were away, and clicking someone's avatar jumps to the line they're
  on. Edits made offline merge when you reconnect, and if they overlap with
  someone else's, Oleafly shows you both and asks before it applies anything.
  AI edits, citations, Zotero, renames, deletes (with Restore), figures and
  changes made outside Oleafly all travel. When two people replace the same
  figure at once, both versions are kept. The main file, compiler, spelling
  language and Typst options are shared, so everyone compiles the same way.
  External commands (shell escape) never travel. Each person can turn them on
  for their own computer after a warning. Sign in with GitHub, any OpenID
  Connect provider, an email link, or a code when the browser can't get back
  to the app. Guests invited by email see only the projects they were invited
  to.

  ![Oleafly with a LaTeX research paper open: the file tree, outline and structure on the left, the source with five coauthors' cursors and highlighted comments, and the compiled PDF](https://cdn.oleafly.com/images/changelog/0.4.7/live-collaboration.png)

- Comments on shared projects. Select text in a LaTeX, Typst or Markdown file
  and comment on it, then reply, mention someone, resolve or reopen. A
  coauthor you mention gets one email about a minute later and can turn those
  emails off.

  ![The Comments pane in Oleafly with threads, mentions and replies on a LaTeX file, next to the source and the compiled PDF](https://cdn.oleafly.com/images/changelog/0.4.7/comments.png)

- Oleafly Server, which your lab runs itself. It's a single Rust binary that
  uses SQLite, keeps files on disk or in any S3-compatible store, and sends
  email over SMTP if you set that up. People sign in with GitHub or any OpenID
  Connect provider, so a university's single sign-on works. Admins get a
  console window in Oleafly for people, access rules, projects, settings,
  email, the security log and connection checks. Every device signs its
  changes, and the server builds each snapshot from that signed history
  instead of trusting uploads. Sign-in by email only appears once the server
  has reached its mail server, and an admin can't turn it on before that. The
  [server guide](https://github.com/Oleafly/oleafly-server) covers setup and
  backups.

  ![Oleafly Server admin console showing people, access rules and the security log](https://cdn.oleafly.com/images/changelog/0.4.7/server-admin-console.png)

- Cloud sync with Dropbox. Connect your Dropbox under Settings > Data
  storage > Cloud sync to back up your Library projects and app settings and
  use them on your other computers. Each project has its own switch, and there
  are Download all and Sync now buttons. Every download is checked against its
  record before it replaces a file, and a file you have open with unsaved
  changes is never overwritten. When two computers edit the same file, both
  versions are kept, each named after the computer that wrote it. Deleting
  most of a project at once puts it on hold until you confirm, and files
  deleted on another computer go to the Trash here. On a new computer, Oleafly
  asks once whether to keep this computer's settings or the synced ones. AI
  chats, passwords and keys stay on your computer, and Git history and
  checkpoints don't sync yet. Projects opened from a folder outside the
  Library aren't synced.

  ![Oleafly Cloud sync settings with the Dropbox card and a list of what syncs](https://cdn.oleafly.com/images/changelog/0.4.7/cloud-sync.png)

- Preflight warns when a citation key is defined more than once.
- Templates of your own. Import template, in the New Project gallery and in
  Settings > Downloads > Templates, adds one from a ZIP, a folder, a page in
  an online LaTeX template gallery, or one of the projects in your online
  LaTeX account. Save as template, in a library project's menu and in the
  toolbar's Export menu, keeps a project's files as a template, and the
  import dialog has a checkbox to keep an imported project as a template too.
  They all show up under Custom in the gallery. Every file comes along as it
  was, licence, class files, fonts and images included, nothing is rewritten,
  and each project you make from a template is its own copy. A template made
  for one LaTeX compiler, such as pdfLaTeX, starts new projects with that
  compiler. A gallery page keeps its author and licence and uses its first
  page as the preview. Importing one needs your online account's sign-in,
  and like the gallery's own button it leaves a copy in that account's
  projects. Settings > Downloads > Templates lists your templates, AI
  generated ones included, and deletes them. Projects made from a deleted
  template keep their files.
- Template packs can be browsed before you download them. Settings >
  Downloads > Templates now shows each pack with a few page previews, and
  opening a pack shows every template in it with a preview of its first
  page, its engine and its licence. Open any template for a larger preview
  and its details, then download the whole pack or just that template, and
  start a new project from it straight away. Long packs load only the
  previews on screen, and the New Project gallery does the same, so a pack
  with hundreds of templates opens and scrolls quickly. When templates in a
  pack ship the same font or other large file, it downloads once and they
  share it.

  ![Settings > Downloads > Templates with the Conference preprint styles pack open and a preview of each template's first page](https://cdn.oleafly.com/images/changelog/0.4.7/template-packs.png)

- Open in Oleafly links. The Open in Oleafly button on oleafly.com/templates
  opens that template in the app, whether Oleafly is running or not: you land
  on its preview in Settings > Downloads > Templates, and Get and create
  project downloads it and starts a new project from it. A link never
  downloads anything by itself. Only `oleafly://template/<pack>/<template>`
  links are accepted, and the rest are ignored.
- Import projects straight from your online LaTeX account. Import a project
  has a new card for it: sign in once in the window that opens, and it closes
  by itself when you're in. Your projects then appear as books or a list, with
  search and a filter for yours and shared ones. Pick one or many and they
  come over with their files, compiler and main file, ready to compile here.
  Import moves your picks into their own view that shows each project's
  progress, and Done closes it. Projects you already imported can't be
  picked again.
  A university's own server works too. The sign-in is kept encrypted on your
  computer, and Settings > Integrations shows it and signs you out. The
  assistant can list and import these projects for you as well.

  ![Oleafly Import a project dialog with options for local files, arXiv, GitHub and an online LaTeX account](https://cdn.oleafly.com/images/changelog/0.4.7/import-online-account.png)

- Keep an imported project in sync with its online copy. With a Git token
  from your online account, the sync button in the toolbar sends your changes
  up and brings your co-authors' changes down, on its own every few minutes
  or when you click Sync now. Edits to different places merge by themselves.
  When the same lines changed on both sides, nothing changes until you pick
  which version to keep for each file. Linking never deletes a file, and
  Oleafly's own project files are never uploaded.
- Select several projects in the library at once. Command-click (Ctrl-click
  on Windows and Linux) selects a project instead of opening it, and dragging
  across empty space selects every project the box touches. A trash button
  next to Import then moves the selection to the Recycle Bin once you
  confirm. Folders you opened in place only leave Oleafly, and their files
  stay where they are. Esc or a click on empty space clears the selection.
- Export your settings to a file and import them on another computer, or hand
  one file to a whole class so everyone's Oleafly looks and works the same.
  Settings > General has an Application Settings card under Terminal command.
  Export saves a readable JSON file laid out like the Settings window, from
  General through each Appearance tab to Shortcuts, and View settings JSON
  shows that file, read-only, as you change things. Font sizes, themes,
  colors, shortcuts, custom words, AI instructions and personas all come
  along. API keys, accounts, integrations and agents never do. Import checks
  every value first: a switch has to be true or false (1 and 0, or "on" and
  "off", work too), a size has to fall in the range the setting allows, and a
  color has to look like #2563eb. If anything is off, nothing changes and the
  card lists what to fix. A good file replaces only the settings it lists, all
  at once. Shortcuts you never changed are saved as "default", so a file made
  on a Mac works on Windows and Linux.
- Typst font packs. Settings > Downloads has five free packs for Typst:
  Chinese, Japanese and Korean, classic text, modern sans and serif, code, and
  icons and emoji. Once a pack is downloaded, every Typst project can use its
  fonts, unless the project turns system fonts off. When a compile warns about
  a missing font that a pack has, the warning offers to download it and compile
  again. Every file is checked against its published checksum. Tested against
  all 838 templates on Typst Universe: 238 of the 505 that were missing fonts
  now have none missing. Chinese text in templates that ask for fonts that
  can't be shared, such as SimSun, now falls back to the pack's CJK fonts.
- Settings > Appearance > Editor has a Cursor height option. Text keeps the
  cursor as tall as the letters, and Line stretches it to the full height of
  the line.
- upLaTeX and pLaTeX for Japanese documents. Pick them under Compiler in the
  compile menu, or leave it on Auto: `jsarticle`, `jsbook` and `jsreport`
  compile with pLaTeX, or with upLaTeX when they pass the `uplatex` option,
  and `jlreq` and the `uj` classes compile with upLaTeX. Both run on a system
  TeX with the Japanese packages, and if those are missing the compile says
  how to add them. The `oleaflyc` command line tool picks the same compiler.
- Cursor blinking replaces the Non-blinking cursor switch. Blink turns the
  cursor on and off, Smooth and Phase fade it in and out, Expand shrinks and
  grows it, and Off keeps it solid. Smooth, Phase and Expand come to rest,
  visible, after about ten seconds without typing. A solid cursor you chose
  before becomes Off.
- Highlight current line, in the same place, turns off the tint on the line
  the cursor is in. A long paragraph is one line in the source, so with
  wrapping on, the tint could cover most of the editor.

### Changed

- AI deny rules in `~/.oleafly/approvals.toml` now refuse their tool in every
  approval mode, Full access included. That covers app tools, MCP tools, the
  command gate and helper agents. Allow rules still apply only in Custom mode.
- Oleafly saves every open file before it compiles.
- The README now leads with live collaboration, cloud sync, importing from an
  online LaTeX account and AI agents, and has new screenshots. Its new hero
  image is the live collaboration screenshot above.
- On Auto, Chinese documents that use the `ctex` classes, the `ctex` package
  or `xeCJK` compile with XeLaTeX instead of pdfLaTeX, and documents that use
  LuaTeX-ja (the `ltjs` classes or `luatexja`) compile with LuaLaTeX.
- Code blocks have a copy button in their top right corner that shows when
  you point at the block. That covers the assistant's answers, release notes,
  the MCP setup snippets, the citation for Oleafly, the add-citation preview,
  the table generator, template sources and agent definitions. The separate
  Copy buttons next to some of them are gone.
- Appearance > Files keeps Hide files from file tree folded until you open it,
  and the Zen mode settings now come before it.
- The Finder Quick Action and the file manager menus repair themselves once
  when Settings finds them out of date or pointing to a copy of Oleafly that
  moved. If that doesn't work, the row shows the same message and Repair
  button as before. A menu that opens another installed copy is left for you
  to decide.

### Fixed

- On a Mac with Safari 16.4 through 18.3, Oleafly stayed on "Loading Oleafly
  Parsers" and never opened. The PDF preview uses pdf.js, which needs a
  JavaScript feature that WebKit only added in Safari 18.4. On older versions
  pdf.js failed before the app had even started. Oleafly now fills in that
  feature itself before any other code runs.
- Searching jumps to a match that is off screen and puts it in the middle of
  the editor, so the next match no longer lands at the bottom edge (#270). A
  match that is already in view stays where it is.
- A figure found through `\graphicspath` no longer shows "asset target ...
  could not be resolved" (#269), and neither does an `\includesvg` file found
  through `\svgpath`. A figure in a chapter is also looked up from the main
  document's folder, where LaTeX runs.
- The editor asks for alt text on `\includegraphics` only when the document
  turns on PDF tagging (#269), through `\DocumentMetadata` with
  `tagging=on`, a test phase or a PDF/UA standard. Without tagging, LaTeX
  does nothing with alt text. The Accessibility check in Preflight still
  lists images without it.
- Clicking in the editor while it was not focused could select everything
  between the old cursor and the click. It happened when the cursor had
  scrolled out of view and you came back from a toolbar menu, the AI panel,
  the PDF or the file tree: the editor jumped to the old cursor as it took
  focus, after it had already noted where you clicked. It now takes focus
  without moving, and the click just places the cursor.
- A latexmk project in a folder with a colon in its name compiled without its
  bibliography. macOS stores a slash typed in Finder as a colon, so a folder
  named "Thesis 2024/25" was enough. BibTeX stopped with "I couldn't open
  database file" and every citation stayed undefined. It now finds the `.bib`
  and `.bst` files, and so does the `oleaflyc` command line tool.
- The built-in engine no longer crashes on documents that use
  `fontawesome5`, a common package in CVs and slides, or anything else that
  asks XeTeX for a glyph name. Tectonic 0.16.9 freed memory it did not own
  there, and the process was killed partway through the compile. The
  built-in engine is now Tectonic 0.17.0, which fixes it and still compiles
  offline from the files earlier versions downloaded. If any compiler
  crashes again, the compile log now ends with a line that says so,
  instead of stopping mid-line with no reason.
- Citation changes to the file open in the editor are no longer lost.
  Adding a citation, importing references or citing Oleafly while the `.bib`
  file was open saved the new entries, but the editor kept the old text, and
  the next keystroke wrote it back over them. In a Typst or Markdown project,
  adding a citation while the main document was open also dropped the
  bibliography line it added there. The editor now shows these changes as
  they happen.
- Apply to document under Accessible export in Preflight, and Citation style
  in References for a Typst project, changed the file open in the editor
  without updating the editor, so the next keystroke undid the change. The
  editor now shows the new text right away.
- On macOS, the PDF viewer could freeze its window when WebKit started a
  garbage collection at the wrong moment. It no longer does, and a window that
  stops answering for 30 seconds while idle now reloads and reopens its
  project and file.
- On macOS and Linux, a placeholder long enough to wrap is no longer cut off
  in the assistant's message box.

## [0.4.6] - 2026-10-09

### Added

- Settings > Appearance > Editor now has Theme in light mode and Theme in
  dark mode, and the editor switches with the app. A theme you picked before
  is used for both. Two light themes are new: Paper, a warm off-white, and
  One Light.
- Settings > Appearance > Editor > Editor colors changes any color of an
  editor theme, with a live preview in LaTeX, Typst and Markdown. Colors are
  grouped by role (headings, commands, citations and references, math,
  comments and more), and a role means the same thing in all three
  languages. Changes are kept for each theme, and theme export and import
  carry them.
- Zen mode hides the toolbar, sidebar, assistant, terminal and the editor's
  tabs and formatting bar so only your writing is left, with the editor at
  full width. Turn it on with Ctrl+Cmd+Shift+F (Shift+F11 on Windows and
  Linux), from the layout menu or the command palette, or on macOS from the
  View menu. Leave it with the same shortcut or by pressing Escape twice. It
  can go full screen, and it can open the PDF beside the editor when you
  compile. Those two options are under Settings > Appearance > Project, and
  the shortcut can be changed in Settings > Keyboard Shortcuts. The Compile
  button and a small status pill sit in the top right corner, over the PDF
  when it's open, and the button shows when the pointer comes near. When a
  compile fails, the pill reads Compile failed, and clicking it shows or
  hides the log.
- Cite straight from your Zotero library while you write. With Zotero 7 or
  newer open on the same computer, and "Allow other applications on this
  computer to communicate with Zotero" turned on in Zotero's Advanced
  settings, type `@` and part of an author, a title word, a year or a key.
  Your whole library shows up next to the project's own references. Picking a
  paper inserts the citation the way the document already cites, and adds
  only that entry to the project's `.bib`, along with the bibliography line
  if the project has none. This works in LaTeX, Typst and Markdown, and Add
  citation lists your Zotero library first. Keys come from Better BibTeX when
  it's installed, otherwise from Zotero's Citation Key field or the Extra
  field, and Oleafly makes one when an item has none. A cited key
  that's missing from the `.bib` offers Add from Zotero, and an entry that
  changed in Zotero offers Update from Zotero. An entry you edited by hand is
  only replaced when you tick it. Search keeps working from the last sync
  while Zotero is closed, and `.bib` entries never include the paths of the
  PDFs on your computer. Settings > Integrations > Zotero tests the
  connection and picks which libraries to search.
- Zotero doesn't have to be open if you connect your zotero.org account in
  Settings > Integrations > Zotero. Group libraries come along too. The
  command palette has Add missing citations from Zotero, Update .bib entries
  from Zotero and Sync Zotero library. Add missing citations checks every
  cited key that isn't in the `.bib`, adds the ones Zotero has, and points
  out keys that cite a paper already in your bibliography. In a project with
  more than one `.bib` file, Oleafly asks once which file gets new
  references and remembers it.
- The first time you cite from Zotero in a paper that lists its references
  by hand, Oleafly offers to move that list into the `.bib`, so every
  reference shares one numbered list. The Academic Article, Elsevier Article
  and Thesis / Report templates now start with a `references.bib`.
- Renaming or moving a file now updates the paths that point to it (#254):
  `\input`, `\include`, `\includegraphics`, `\bibliography` and similar
  commands in LaTeX, `#include`, `image()` and `bibliography()` in Typst, and
  links and images in Markdown. With the cursor on a path, press F2 or
  choose Rename file from the editor's right-click menu. You can also use
  Rename in the file tree, or drag the file to a new folder. The Rename file
  dialog takes a full path, so it can move the file too, and it creates
  folders that don't exist yet. Settings > Appearance > Editor sets whether
  Oleafly asks first, always updates the paths or leaves them alone.
- Cmd+= and Cmd+- zoom the whole app, the editor and PDF included, and
  Cmd+0 sets it back to 100% (Ctrl on Windows and Linux). The level goes
  from 80 to 200%, and the command palette has Zoom In, Zoom Out and Reset
  Zoom. Every Oleafly window follows the same level, which is remembered and
  can also be picked in Settings > Appearance > App. The keys can be
  changed in Settings > Keyboard Shortcuts. Inside the PDF they zoom the app
  too, so the PDF itself zooms with its toolbar, a pinch or Ctrl+scroll, and
  the PDF zoom shortcuts setting is gone.
- Settings > Appearance > Editor has a Use the app font switch. With it on,
  the editor uses the App font and App font size.
- Cmd+Option+P (Ctrl+Alt+P on Windows and Linux) shows or hides the PDF
  beside the editor, the way Cmd+B does for the sidebar. It works in Zen mode
  too, so a PDF opened by compiling can be put away without leaving Zen. It's
  in the command palette, and the key can be changed in Settings > Keyboard
  Shortcuts.
- Cmd+, opens Settings on macOS, and Ctrl+, does the same on Windows and
  Linux, including from the detached PDF window. On macOS the Oleafly menu
  also has a Settings item. You can change the shortcut in Settings >
  Keyboard Shortcuts. The Settings button's tooltip, the command palette and
  the shortcut list (Cmd+/) show the current one (#256).
- The editor font and the app font can be any font installed on your
  computer. Each name in the list is drawn in its own font, the editor's list
  puts monospaced fonts first, and you can type to search either list or to
  use a name it doesn't show. Symbol fonts such as Wingdings are left out,
  since they would turn every letter into a picture, and a saved font that
  isn't installed gets a note under the setting. Line height has a Custom
  choice for an exact value from 1 to 3. New Cursor width and Cursor color
  settings make the editor cursor 1, 2 or 3 pixels wide and give it your own
  color, one for light editor themes and one for dark ones. Letter spacing
  adds room between characters, and the editor font size takes any value
  from 6 to 100 pixels instead of stopping at 20 (#257).

### Changed

- The Settings window is wider, and it narrows with the app window down to a
  minimum. The accent colors sit beside their label when there's room.
  Color pickers are smaller, the size of a switch's knob, and the terminal
  colors use the same picker. Selected items in menus, lists and settings
  show a filled check in the accent color. Radio choices keep their dot.
  Things that are installed, downloaded or connected get a green check
  instead, and status labels such as Ready and Connected drop their check
  icon.
- Expandable cards, such as the agents and AI providers in Settings, the
  tour guides, and Recent chats in the assistant, keep their icon on the
  left and put the arrow on the right.
- In Preflight, the Show what the reader sees button is now called Screen
  Reader.
- The counts beside the sidebar section titles and Recent chats now use the
  accent color.
- The Export menu shows a different icon for each file type: ZIP, PDF, PNG,
  Word, HTML, Markdown, Typst, LaTeX and plain text.
- Syntax colors now follow the roles in Editor colors, so a few things look
  different. In
  LaTeX, section commands and their titles use the heading color, citation
  keys and environment names take the color of their command, and math is
  one color. Markdown citations such as `[@key]` and `@key` are highlighted,
  and bracketed citations no longer look like links.
- The home screen's Grid background has wider squares that fade out toward
  the edges.
- Every sidebar view now remembers its scroll position, expanded folders and
  open sections for each project.
- Dragging a scrollbar quickly through a long document, the file tree, the
  outline or the Source Control list no longer flashes blank or
  unhighlighted areas on macOS and Linux. These views draw their own thin
  scrollbar, so the content and the scroll position always move together,
  and long lists react faster to hovering and right-clicking.
- Only content you'd want to copy can be selected now: your documents, the
  PDF, logs, chat messages and the text in Settings and dialogs. Toolbars,
  icons, labels, placeholders and the list of settings on the left no longer
  highlight when you drag across them. Cmd+A (Ctrl+A on Windows and Linux)
  selects the content of the view you're in, such as the whole PDF or
  the whole log, instead of the whole window, and clicking anywhere else
  clears the selection.
- Large compile logs open right away and scroll without blank areas. A log
  of 100,000 lines opens in about a tenth of a second instead of more than
  two, and Select All followed by Copy copies the whole log.
- The PDF preview keeps your place when a recompile replaces the PDF, stays
  filled while you zoom, and redraws far fewer pages while you drag the
  divider next to it. The detached preview window now behaves the same way.
  Going from the editor alone back to a layout with the PDF shows it right
  away, at the same spot, instead of loading it again.
- The home page, the project list and the command palette open faster. A
  streaming reply, from the built-in assistant or from an agent such as
  Claude Code or Codex, now redraws only the message that's coming in.
  Visual mode, Checkpoints history and the sidebar also do less work while
  you type.
- Closing a project now frees the memory its spell checking and document
  analysis were using, so memory no longer climbs each time you open and
  close a project. Opening a project reads its files in one batch instead of
  one at a time.

### Fixed

- Pressing Compile or Cmd+Enter right after opening a project could do
  nothing if you had already edited the document. The compile that runs
  when a project opens gave up because of the edit, and it took your
  request with it. Your compile now always runs.
- Searching a long list, such as the model picker, now shows the results
  from the top. Before, the list kept its old scroll position, so the best
  match could be out of view. Each Settings section also opens at the top
  instead of where you left the previous one.
- Reset to defaults in Settings > Appearance now also clears Theme
  customization, so a primary color set there no longer survives the reset.
- With a zotero.org account connected, Settings no longer shows the steps for
  finding an API key.
- The default compile engine in Settings > Engines never applied (#259).
  Projects from the New project dialog, imports (ZIP, folder, arXiv and
  GitHub) and converted documents all started on the built-in Tectonic
  engine, which downloads packages the first time it needs them. New,
  imported and converted projects now start on the engine you picked, and
  an opened folder without an engine of its own
  follows it once you trust the folder. An imported project that pins
  pdfLaTeX, XeLaTeX or LuaLaTeX keeps that compiler on latexmk.
- After a click on the PDF, its keyboard shortcuts worked once and then
  stopped: re-rendering a page removed the text that had focus. Clicking
  the page margins or the gray background didn't give the PDF focus at
  all. The preview now takes focus from a click anywhere in it and keeps it
  through re-renders.
- App font size now scales every piece of interface text. Section titles in
  the sidebar, count badges and other small labels used to stay the same
  size whatever it was set to.
- The search field in the sidebar no longer draws a bright border when it has
  focus. A light background tint shows it instead.
- Project cards keep the engine and the Updated date on one line each, cut
  short with an ellipsis instead of wrapping. They use the full width and
  only make room for the info button while it shows.
- The file tree no longer gets wider every time you resize the window or the
  PDF preview leaves full screen. It keeps the width you gave it.
- The App font setting in Appearance now changes the font of the whole
  interface, including toasts and the PDF, presentation, browser and update
  windows. Before, it had no visible effect.
- Theme customization shows the default colors of the light palette while
  the app is dark, and of the dark palette while it is light. The swatches
  of the mode you weren't using were blank.
- On Macs with a Safari version older than 26.2, the PDF preview drew the
  text of most documents in a stand-in font instead of the fonts embedded in
  the PDF. Letters came out widely spaced, ligatures such as "ffi" broke
  apart, and fonts like Libre Caslon or Playfair Display looked like Times.
  The preview uses newer JavaScript features that those versions lack, and it
  now brings its own copies of them, so the preview matches the PDF again.
- The PDF preview looked soft at high zoom and when fitted to the width of
  a wide window, because pages were drawn at no more than about five
  megapixels (#258). The part of the page you're looking at is now drawn
  again at full sharpness, and the preview redraws when the window moves to
  a screen with a different pixel density.
- The math preview in visual mode stayed on top of dialogs that opened over
  the editor.
- On macOS, a shortcut recorded with Option, such as Ctrl+Option+T, was
  saved as the character Option types and couldn't be used for a menu item.
  Shortcuts with Option now record and match the key you press.
- The outline showed raw LaTeX in some section titles, such as colour
  commands, font switches and `\nameref`, listed headings found inside macro
  definitions, and left out headings made with your own macros that wrap
  `\section`.
- Citations to an entry added to the `.bib` while that file wasn't open in
  the editor, for example by the assistant or from Zotero, stayed flagged as
  undefined until you typed in the document.
- After you had worked with about 64 different LaTeX packages in one
  session, across all the projects you opened, completions and hover help
  for any package you used after that never appeared until you restarted
  Oleafly. They now load for every project.

## [0.4.5] - 2026-10-05

### Changed

- On Linux, the main window stacked the desktop's title bar and a separate
  menu strip on top of Oleafly's own toolbar. It now looks like it does on
  Windows: the toolbar sits at the top with minimize, maximize and close
  buttons, you drag it to move the window, and you double-click it to
  maximize. Any edge or corner resizes the window, and the corners are
  slightly rounded unless the window is maximized, full screen or snapped to
  one side. Shortcuts like Ctrl+` for the terminal now go through Oleafly
  directly, and Ctrl+T, Ctrl+L, Ctrl+W and Ctrl+R still work while a web page
  in the browser panel has focus.
- Picking system LaTeX in the engine dialog also allows external commands
  when the project needs them, instead of asking again with a separate
  checkbox. The dialog says so before you click. Trusting a folder still
  doesn't allow them.
- The engine dialog opens on its own when the first compile after opening a
  project hits a gap in the built-in engine, and "Switch to pdfLaTeX and
  recompile" now shows the preview.
- "Choose engine" now sits to the left of Compile.
- The Layout menu showed the same icon for five of its seven layouts. Each
  layout now has its own icon that shows which panes it opens: the editor,
  the preview and the AI assistant.

### Fixed

- Since 0.4.3, typing could lag with the PDF preview open, worst on Linux
  (#248). Letters kept appearing after you stopped, and holding Backspace
  deleted past where you let go. Each keystroke made the window lay out the
  whole preview again and redraw the toolbars, file tree and preview. Typing
  with the preview open is now faster than in 0.4.2.
- On macOS and Linux, a page full of spelling or grammar underlines was slow
  to redraw. The underlines now draw about four times faster, so scrolling,
  hiding the sidebar or switching layouts no longer stalls in a document with
  many flagged words.
- A project that compiles with system LaTeX had no way to allow shell
  commands, so documents using minted, PythonTeX or `\write18` couldn't
  compile. The error pointed to an "Allow LaTeX shell commands" setting that
  didn't exist. When a compile is blocked, or the failed compile shows the
  project needs shell commands, a banner above the editor now offers "Allow
  external commands".
- On Linux, dropping a file from the file manager onto the Files panel
  replaced the whole window with a preview of that file, and the window
  wouldn't close for a while after (#247). Files and folders dropped on the
  Files panel are now copied into the folder under the pointer. A drop
  anywhere else is ignored instead of opening the file.
- On Linux, the Oleafly package had no description, so Ubuntu's App Center
  showed "(none)" before installing, and the app landed under "Other" in app
  menus. The package now has a proper description and sits under Office with
  search keywords. It also ships AppStream metadata, so software centres show
  the icon, developer, license, screenshots and current version once Oleafly
  is installed. The window icon is sharp now instead of a scaled-up 32 pixel
  image.
- On Linux, the window could go blank and stop responding if it reloaded
  while the PDF preview was still drawing a freshly compiled PDF. WebKitGTK
  crashed in the code the preview used to unpack compressed PDF data. The
  preview now unpacks it another way on Linux, and if a window's page ever
  crashes Oleafly reloads it instead of leaving the window blank.
- On Linux, the browser window showed each web page halfway down, under an
  empty band, with the bottom of the page cut off. Pages now start right
  under the toolbar and fill the window as you resize it.
- On Linux, dropping an image from the file manager into the editor, a PDF
  onto PDF import, or a document onto a converter did nothing. They now take
  the dropped file, as they do on macOS and Windows.
- When system LaTeX was already selected, the engine dialog showed a disabled
  "Already selected" button and nothing else to do. It now offers Recompile.
- On Windows PCs without Microsoft's Visual C++ runtime, Typst projects
  didn't compile and the LaTeX language server (TexLab) didn't start. Both
  need a runtime file that Windows doesn't include, so Oleafly now installs it
  next to the app.
- Drawing a circle by dragging up and to the left no longer makes it jump
  sideways when you let go.
- A LaTeX run that produced no pages now says "No pages of output." in the
  log instead of "undefined".
- When an EPS image can't be converted and the log quotes its name with
  straight quotes, the compile hint now names the file.
- A BibTeX log with an entry error followed by a command error now reports
  both, each at its own line. The command error used to borrow the entry
  error's message, and the real one was lost.
- Typst preflight no longer skips the rest of a line after a link written
  right after a word, such as `xhttps://example.com`. Typst treats that as a
  link too.
- One file Oleafly couldn't read stopped project intelligence (the outline,
  references and go-to-definition) for the whole project. That file is now
  reported on its own and the rest keeps working. Analysis also no longer
  waits forever when the background worker sends back a mismatched answer.
- Code completion kept only the suggestions before a malformed one from the
  language server. It now skips just the bad item.
- In Typst projects, a string ending in an escaped backslash such as
  `"C:\\"` no longer shows a false unclosed-string error. References, labels
  and images inside raw text are no longer treated as real ones, and a `//`
  inside a string no longer hides the rest of the line.
- Completing a LaTeX command whose optional default holds `\`, `$` or braces
  now inserts the default exactly as written. The linter no longer reports a
  missing body for a definition whose default contains a `]` inside braces,
  and its `\)` and `\]` messages now appear in your interface language.
- Pressing Enter on an empty last item of a nested list near the end of a
  document no longer throws an error in the Visual editor.
- Converting LaTeX math to Typst now handles `\hspace*`, a mismatched
  `\end{...}` no longer repeats a row, and `\left`/`\right` with word
  delimiters keeps the words apart.
- Files ending in `.dockerfile` get Dockerfile highlighting, and Markdown
  footnote references such as `[^note]` are no longer spell-checked.
- Rename now reports a write failure when none of the language server's
  edits could be saved, instead of "Nothing to rename.", and the default new
  name leaves out a trailing period.
- arXiv links wrapped in LaTeX braces no longer produce ids with stray `}`
  or `,`, so papers you already cite are not suggested again. Hayagriva
  author lists written as a bare `-` followed by an indented entry are read.
- The assistant no longer loses the first part of its reasoning. Text that
  arrived in the first moments of each thinking phase used to be dropped.
- If the connection to the AI provider dropped and the assistant retried,
  the reply and reasoning it streamed after the retry could disappear. They
  now stay in the chat.
- New file and New folder from the file tree's right-click menu no longer
  close the name box before you can type.
- Opening a project whose PDF is restored from the last session no longer
  labels that successful compile "Failed".
- When converting a LaTeX project to Typst, the first `\input` or
  `\include` on a line of text is now checked, so a missing file named there
  is reported.

## [0.4.4] - 2026-10-03

### Added

- The project search on the home screen understands GitHub's search syntax.
  Type `engine:typst`, `is:bookmarked`, `-kind:image`, `created:>@today-1w`
  or `sort:name-asc`, combine terms with AND, OR and parentheses, and list
  alternatives with commas, as in `engine:typst,markdown`. A dropdown
  suggests qualifiers, values, AND, OR and Exclude as you type, values are
  highlighted, and a mistake gets an amber tint and a short note. The
  Advanced filters panel edits the same text, so both always agree, and it
  gains a Sort by menu.
- Import your whole Zotero library from a project's References panel.
  Connect Zotero in Settings > Integrations with your user ID and an API key.
  Oleafly checks the key with Zotero before saving it, then brings in up to
  5,000 items as BibTeX. References already in the bibliography are skipped,
  as with file imports.
- alphaXiv connects as an MCP server. Paste an API key from alphaXiv's
  Settings > API Keys and the assistant can search papers, read them and use
  your alphaXiv library, asking you before each call. A key alphaXiv refuses
  is not saved.
- Settings has a search box. Type a word such as "theme", "Zotero" or
  "spelling" and the list narrows to the sections and settings that match.
  Pick one to jump to it.
- The Explorer shows Git status next to changed files, with the same letters
  as Source Control (M, U, D and so on). File names keep their normal
  colour, and a folder that holds changes gets a dot.
- Settings > AI Assistant > Skills has a search box. It filters your skills
  and the Domain shelf together, and the shelf can be narrowed to one domain.
- When a model in Plan mode answers without a plan, a note says so.
- Each CLI agent in Settings > AI Assistant > CLI agents has a Program row. It
  shows the program Oleafly found and where, and you can choose another file
  or type its location (#84). Test starts the agent in an empty folder before
  anything is saved, and if it fails it says why in one sentence with one
  thing to try next. The assistant's setup card now has a Set up button that
  opens the right agent in Settings.
- After an agent or the Oleafly assistant changes files, a line under its
  reply says how many. Review shows each change, Undo puts a file back and
  Redo brings the change back. For this, Oleafly keeps a copy of the project
  from before each turn in its own data folder, never in your project (#84).
  Build output such as `.aux` and `.log` files is listed apart and left out
  of Undo all.
- Permission requests from CLI agents show the change the agent wants to
  make before you allow it.
- The CLI agent home has research starting points: Literature sweep, Related
  work, Citation audit, Manuscript review, Reproducibility audit, Figure
  audit, Git review and Reference cleanup. They fill in the message and wait
  for you to send it. A skill you pick is sent with its instructions, so
  agents without Oleafly's tools, such as Pi, can use it.
- Export a CLI agent conversation as Markdown or JSON from the history menu.
  Conversations also record the Git commit they started from.
- When Git isn't installed, Source Control says so and explains how to get it
  on your system instead of showing buttons that fail. On a Mac without
  Apple's developer tools, checking for Git no longer makes macOS offer to
  install them.
- Each Reset button in Settings shows a small dot when something it would
  reset is not at its default.
- File paths and web addresses in the project terminal are links. Hover one to
  see where it points, and Cmd-click it (Ctrl-click on Windows and Linux) to
  open it. A source file opens at the line and column the output names, such
  as a LaTeX or Typst error, a Python traceback or a grep result. PDFs and
  images open in their viewer, and web addresses open in the browser. Only
  paths to files inside the project become links.
- Settings > Engines > Typst lists Typst 0.11 to 0.15. Oleafly downloads the
  version you pick and checks it against a published checksum, and a Typst
  already installed on your computer shows up there too. Each project can pin
  its own version from the Compile menu. When a project pins a version this
  computer doesn't have, the compile area offers to download it instead of
  compiling with a different one. The language server follows the project's
  version, and `oleaflyc` respects the pin. Settings can also build a project
  with a newer Typst and list the errors and warnings that would change before
  you switch.
- Browse Typst Universe from the Typst toolbar, insert an import, and see a
  hint when a package has a newer release. A project can keep its packages in
  a `typst-packages` folder so it compiles offline and on other computers.
  Offline mode now covers Typst.
- A project's `fonts` folder reaches Typst and the language server, and system
  fonts can be turned off. The font picker in Document settings lists every
  font Typst can find and where it comes from. Build variants set `sys.inputs`
  values from the Compile menu, and a reproducible build gives the same PDF
  every time.
- With Auto compile on, a Typst project keeps one Typst process running and
  refreshes the PDF as you type.
- Typst projects can export EPUB, pages as PNG or SVG, and the document as
  HTML, and export preparation offers PDF/A and PDF/UA. With Typst 0.13 or
  newer, Word, HTML, Markdown and EPUB exports go through Typst's own HTML
  output, so equations and references survive.
- Go to PDF and clicking in the PDF jump between Typst source and the page, as
  they do for LaTeX, in projects on Typst 0.13 or newer.
- Visual mode works in Typst files: headings, emphasis, lists, rendered math,
  images, editable tables, reference chips and footnotes, with the source
  shown where the cursor is.
- Typst files get folding, sticky headings and breadcrumbs. Math pairs with
  `$`, lists continue on Enter, and `/` opens snippets. Completion covers
  functions, file paths, labels, packages and bibliography styles. Rename, Go
  to definition, signature help and Format document (typstyle) come from the
  language server. Settings > Appearance > Editor has a Typst group for format
  on save, the formatter's line width and indent, parameter name hints in
  function calls, and Typst lint checks.
- Typst has the insertion tools LaTeX has: a figure dialog that also edits
  existing figures, pasting or dropping images, tables, citations, labels and
  cross-references, equations of every kind, and symbols with their Typst
  names. Tables imported from CSV, TSV, Excel or JSON can stay linked to their
  data file. Image to Typst on the toolbar turns a picture of notes, equations
  or a table into Typst with an on-device model.
- Typst math previews while you type, the Equation tool has a Typst mode, and
  LaTeX math pasted into a Typst file can be converted with "Paste as Typst
  math".
- Typst compile errors show in the editor with the exact span, the source line
  and Typst's hints. Common errors come with a plain explanation.
- Preflight checks Typst sources too: unresolved references and citations,
  missing alt text, document metadata, missing images, privacy and blind
  review.
- The editor toolbar has Packages, Document insights and Document settings for
  each engine where they make sense. For LaTeX, Packages searches CTAN, shows
  whether a package is already loaded or installed, and adds the `\usepackage`
  line to the preamble. Document insights lists the figures, tables,
  equations, labels, citations and TODOs of a LaTeX, Typst or Markdown
  document and copies its submission metadata. Document settings changes
  paper size, margins, font, language, line spacing and numbering by editing
  the LaTeX preamble, the Typst `#set` rules or the Markdown front matter.
- Present slides from any compiled PDF, with an optional presenter view that
  shows the next slide, a timer and speaker notes.
- Convert a LaTeX project into a new Typst project. A report lists what needs
  attention and how the first compile went.
- The diagram composer starts by asking what the diagram is for: TikZ for
  LaTeX, a fletcher diagram for Typst, or a Mermaid flowchart for Markdown.
  All three share the canvas, and the code panel and the drawing stay in step
  in both directions. Code the canvas can't draw is kept as written, and a
  notes button says what it is. Typst diagrams preview with the project's own
  Typst, and Mermaid with the app's Mermaid renderer. "Draw a diagram" on a
  document's toolbar skips the question and uses the document's language, and
  Markdown documents now have that button too. Diagram projects come in all
  three languages, and the composer imports `.tikz`, `.tex`, `.typ`, `.mmd`
  and `.md` files. Mermaid diagrams inserted into Markdown also show up in the
  compiled PDF.
- Ten Typst converters on the Tools page, five new Typst templates, a
  bibliography style picker and Hayagriva support for Cite Oleafly.
- The assistant can preview and insert CeTZ figures in Typst projects, and
  several bundled skills now cover Typst.
- `oleaflyc` follows a project's Typst settings: the pinned version, vendored
  packages, font folders, system fonts, inputs, variants (with `--variant`)
  and reproducible builds. `oleaflyc doctor` lists them, and Typst errors in
  the terminal now include Typst's hints.
- Editor tabs have a right-click menu that closes the tab, the others, every
  tab to the left or right, or all of them. A middle click closes a tab.
  Files the assistant opens carry a small sparkle mark, and one button in the
  tab bar closes all of them. The command palette has Close all editor tabs
  and Close files the assistant opened.

### Changed

- Oleafly now ships Typst 0.15.1 and the Tinymist 0.15.8 language server.
- The compile menu shows only the options that do something for the project's
  engine. Typst and Markdown projects no longer list the syntax check, the
  fast compile mode or "stop on first error", and latexmk projects no longer
  list the fast mode.
- External agents connected over MCP see the project's engine in
  `get_status`. The figure tools write CeTZ or fletcher in Typst projects
  instead of LaTeX, and refuse to run in Markdown projects.
- `oleaflyc build` and `oleaflyc watch` print a note when a flag such as
  `--fast` or `--offline` has no effect for the project's engine.
- When you edit during an automatic compile, Oleafly stops that compile and
  starts again with your latest text, so the PDF catches up sooner. It never
  stops a compile you or an agent started, one that is downloading packages or
  nearly done, or two in a row.
- Focus shows as a border colour or a background tint everywhere. No control
  draws a focus ring any more, and Settings toggle rows, which showed no
  focus at all, now do.
- The home toolbar and dock are flat, with a plain border and no shadow.
- Every side panel header (Explorer, Search, Source Control, Preflight,
  References, Research workspace and MCP activity) uses the same icon and
  title size. A title that doesn't fit ends in an ellipsis, and the icon
  keeps its size.
- Toasts are wider, with the close button inside on the right.
- A new project gets a random cover colour from the palette when you don't
  pick one, instead of always the same blue.
- Dialogs share one look: the same backdrop, panel and corners. In light
  mode a few dialogs that used a grey panel are now white, and every dialog
  covers the floating assistant and quick-action buttons.
- Status pills, spinners, settings rows, empty states and section headings
  look the same on every screen. Spinners stop when the system asks for
  reduced motion.
- File sizes use one format everywhere, with the unit translated in every
  language, and times such as "5 minutes ago" are counted the same way in
  every panel.
- The figure picker and `\includegraphics` completion no longer offer GIF,
  WebP or BMP images, which LaTeX can't include.
- The agent list in New research task shows each CLI agent's own logo
  instead of a terminal icon.
- On macOS, the app menu has Hide, Hide Others and Show All, and a new Window
  menu has Minimize, Toggle Full Screen and Bring All to Front, so Cmd+H,
  Option+Cmd+H, Cmd+M and Ctrl+Cmd+F work. Cmd+H and Cmd+M can no longer be
  assigned to app shortcuts on macOS.
- On Linux, Toggle Browser now defaults to Ctrl+Alt+B, because Ctrl+Shift+B
  makes a blockquote in the visual editor. If you still had the old default,
  it moves to the new one, and a shortcut you chose yourself stays.
- On Windows, release builds no longer reload the app on F5 or Ctrl+R, print
  it on Ctrl+P, or open the built-in find bar. Pages in the browser window
  keep those keys.
- Integration tabs and Citation Search sources show each service's own logo.
- In the spelling dictionary list, download sizes and the installed check sit
  at the right edge of each row.
- Notes in General settings have an info icon.
- The assistant's literature search uses the OpenAlex API key and contact
  email saved in Settings.
- Without a Serper key, Citation Search leaves Google Scholar out instead of
  listing it as a failed source.
- Paths inside your home folder show as `~/…` in Settings, version history,
  engine and agent details, and in chat.
- File paths in Settings, such as CLI agent programs, Storage and engine
  locations, are blurred until you hover over them or tab to them, so a
  screenshot of Settings doesn't show where your files live.
- Each skill has one switch. With a project open, All projects and This
  project at the top of the list choose what the switches change. A skill set
  differently for the project says so and has a Reset.
- The welcome screen's New project and Open a folder cards have pictures, like
  the cards in Start a new piece of work, and so does each source in Import a
  project. The pictures are ready before a dialog opens instead of popping in.
- The bottom of the Settings sidebar has Discord, X, GitHub, Docs and Release
  notes buttons, with a divider between each, and Cite Oleafly is now the last
  section of Help & About. Release notes opens What's new.
- The Float the assistant button has a picture-in-picture icon, so it no
  longer looks like Hide.
- Pinned headings at the top of the code editor are a little taller and line
  up with the line numbers below them.
- The PNG export items read "Export as PNG" and "Export page as PNG", and the
  template button reads "Generate a template".
- Settings > Dictionary lists every rule the academic profile keeps off,
  instead of scrolling them in a small box.
- The selected Settings section has a border instead of a shadow, and the
  empty states in Source Control show their icon above the text.
- What's new folds long release notes: older releases start closed, and big
  sections of the newest show a count you can open.
- A project Oleafly creates or imports now starts with one Git commit of its
  files, called "Create project", so the Git panel shows real differences
  from the start. Git hooks and commit signing never run for it, and it is
  skipped for projects over 100 MB or with files that usually hold passwords
  or keys, such as `.env`.
- Oleafly now finds CLI agents installed with npm, pnpm, Scoop, winget and
  similar tools on Windows, on any drive, and sees programs installed after it
  started. Pi also works in folders with spaces in their names on Windows.
- Agent setup no longer tells you a program is missing from your PATH. It
  says what Oleafly found and why it can't use it, such as a PowerShell
  script where a `.cmd` or `.exe` is needed.
- Project cards show what the project is (Document, for example) on the
  cover and its engine under the card, and they say LaTeX instead of naming
  the LaTeX engine. The engine filter does the same: `engine:latex` finds
  LaTeX projects, and `engine:tectonic` still works.
- Undo and Redo on the editor toolbar are greyed out when there is nothing to
  undo or redo.

### Fixed

- Clicking the PDF of a LaTeX project with `\include` or `\input` chapters
  could open `main.tex` instead of the chapter, most often on the last page of
  a chapter. Clicks inside a paragraph often landed on its heading or another
  sentence, and clicking a table of contents entry jumped into whichever file
  was open. A click now opens the line under the pointer in the file it came
  from, and Go to PDF also finds lines in the middle of a paragraph (#234).
- Files the assistant wrote opened as tabs at the far left of the tab bar
  instead of after the tabs already open.
- On a narrow window, the LaTeX toolbar hid buttons without offering the More
  menu, and the Typst toolbar cut its buttons off. Every editor toolbar now
  moves the buttons that do not fit into More, at any width.
- Typst projects could refuse to compile with "Syntax check found errors"
  because the check before compiling ran the LaTeX checker on Typst source.
  The check now runs only for LaTeX.
- A table imported from CSV or Excel into a Typst document did not compile.
  The table now compiles, keeps its caption, takes a label you can cite with
  `@`, and uses the same top, middle and bottom rules as the LaTeX version.
  Cell text that Typst would read as markup is escaped.
- Cmd+/ (Ctrl+/) did nothing in Typst files. It now comments and uncomments
  lines with `//`.
- Typst files never showed the banner for changes made on disk, or the notice
  that a file is read-only.
- Exporting a Typst equation as SVG came out wrong, because the math went
  through a TeX renderer that cannot read Typst. Typst now draws the equation
  itself, and PNG export is available too.
- Spell check in Typst files gave up at a stray `"` inside a caption or table
  cell and skipped the rest of the file. It also never looked at captions,
  table cells or template fields such as `abstract:`, and it flagged code
  written after `#context`. All of that is fixed, `\u{e9}` now reads as é,
  and grammar checks the same text that spelling does.
- Word counts for Typst files counted code and comments, cut lines at `%`
  and found no headings, figures or equations. They now follow Typst's rules.
- Adding a citation to a Typst project whose bibliography is a Hayagriva
  `.yml` file, or a list of files, wrote it to a different `.bib` file. It
  now goes into the bibliography the document declares, converted to
  Hayagriva when needed, and keys in Hayagriva files complete and resolve.
- Markdown projects never offered EPUB or PowerPoint export, because the
  Export menu showed EPUB only for a LaTeX book, report or memoir class and
  PowerPoint only for Beamer. Markdown now offers both.
- Clicking inside the Advanced filters panel while one of its menus is open
  now closes only that menu, so you can set several filters in a row.
- On macOS, Cmd+A in the editor selected only the lines on screen, so
  deleting or copying after it left the rest of the file behind. Cmd+A and
  Edit > Select All now select the whole file, and in the terminal they
  select the terminal's text.
- On macOS, the editor ignored typing and shortcuts after the app opened and
  after leaving full screen, until you clicked in the window. The same
  happened in a newly opened preview or browser window.
- On Windows, typing after switching back to Oleafly with Alt+Tab or the
  taskbar did nothing until you clicked in the window.
- On macOS, Cmd+Z and Shift+Cmd+Z did nothing in text fields on the home
  screen, during a tour, and in the preview and browser windows.
- Edit > Undo and Redo, clicked while another Oleafly window was in front,
  undid the last change in the paper.
- Changing the app language put the terminal, browser and Open Folder
  shortcuts back to their defaults until the next launch.
- On macOS and Linux, the terminal, browser and Open Folder shortcuts still
  worked during a tour.
- Files dropped on a page in the browser window were ignored.
- The browser window couldn't be moved: its tab strip was not allowed to
  drag the window. It now drags from any empty part of the strip.
- With Settings open, the command palette and search opened behind it.
- In the browser window on macOS and Linux, Cmd+L, Cmd+T, Cmd+W and Cmd+R
  (Ctrl on Linux) did nothing while a page had focus. File and View now have
  New Tab, Open Location, Close Tab and Reload Page, active while a browser
  window is in front.
- On macOS and Linux, a terminal, browser or Open Folder shortcut on a key
  the menu can't use, such as an Option-layer character, was saved but did
  nothing, and the old shortcut stopped working too. The recorder now says
  the key can't be used.
- While recording a shortcut in Settings, pressing the current terminal,
  browser, Open Folder or Quit shortcut ran it instead of recording it.
- On Windows, Ctrl+Shift+B in the visual editor opened the browser instead of
  making a blockquote.
- On Windows, file names in confirmations and dialogs showed the whole path.
- Searching the project could show results for an older query, or keep
  showing results after the search box was cleared.
- Font and template downloads could show "undefined" as their progress label
  while a skill was downloading.
- The Tasks and Linked folders tabs in Research workspace ran past the panel
  in a narrow sidebar. They now share the width and shorten a long label with
  an ellipsis, like the References tabs.
- The tabs in Settings > Integrations made the whole Settings pane scroll
  sideways when they didn't fit. They now scroll on their own, like the tabs
  in Appearance, AI and MCP.
- Refresh in a provider's model list sometimes seemed to do nothing. It stays
  locked for 30 seconds after each check, and hovering it now says so and
  counts down. A quick check also shows at least one full turn of the icon.
- Every item in the model picker and other searchable lists showed a
  not-allowed cursor. Only items you can't pick show it now.
- Clicking a colour circle in Theme customization seemed to do nothing,
  because its picker opened behind the Settings window. The circle now opens
  the system colour picker.
- The alphaXiv integration could not work. Its key link led to a missing page
  and its tools called addresses alphaXiv does not serve.
- Zotero credentials were saved but never used.
- The OpenAlex card showed Connected only when an email was saved, not a key,
  and its rate limits link opened the help home page.
- Opening Chat history left the editor's pinned headings bright on top of the
  dimmed window. The dialog now covers the whole window, and the Find widget
  no longer hides behind pinned headings either.
- The math preview showed a scrollbar under equations that fit. It now sizes
  to the equation, and shrinks one that is too big for the space.
- The divider above the terminal turned into a thick dark bar on hover,
  because the window backdrop showed through it. It is a thin line with a
  light tint.
- Hovering the Outline or Structure header in the sidebar left a strip at the
  top unhighlighted, where the resize handle sat.
- Cmd+Enter (Ctrl+Enter on Windows and Linux) compiles without also inserting
  a blank line or a line break in the editor.
- Word, HTML, EPUB and PowerPoint exports keep citations and list the
  references from the bibliography the document names. `\eqref` shows the
  equation number from the last compile instead of `[label]`.
- Importing Markdown into a LaTeX project turns `[@key]` citations into
  `\citep` and `\citet` and copies the bibliography into the project, so
  References is no longer empty. The Markdown to LaTeX converter in Tools does
  the same.
- A Typst file and a LaTeX file in the same project no longer share labels, so
  a label used in both no longer shows as "defined 2 times", and renaming one
  doesn't rename the other.
- The math preview renders equations that contain `\label`, `\nonumber` or
  `\notag`, and shows `\ref` and `\eqref` as placeholders instead of an
  error.
- On macOS, Biber from TeX Live or Oleafly's own TinyTeX failed to start with
  recent Xcode tools, so pdfLaTeX projects with a bibliography didn't compile.
  Oleafly now runs the copy of Biber built for your Mac's processor.
- The plan approval card no longer covers the end of the assistant's reply.
- On Linux, the terminal could fail with "Unable to spawn /bin/zsh" when
  zsh wasn't installed and Oleafly was started without `$SHELL` set, as some
  desktop launchers do. The terminal and agent commands now use the first
  shell that exists: `$SHELL`, then your account's shell, then `/bin/sh`.
- On Windows, installing an agent bridge failed with `EISDIR: illegal
  operation on a directory, lstat 'D:'` on current Node.js versions, and a
  bridge that did install could not start (#84).
- On macOS, agents installed in folders only your shell knows about, such as
  `~/.local/bin` or an nvm folder, were missed when Oleafly was opened from
  the Dock or Finder.
- One very large edit from an agent, such as a whole `.bib` file, no longer
  ends the conversation.
- The agent picker no longer pushes the assistant panel sideways when the
  panel is narrow and the agent has a long name.
- On macOS, Oleafly no longer shrinks into the top-left quarter of the
  screen in full screen after the Mac wakes from sleep, which happened
  mostly with a Retina external display (#169). macOS now keeps the page the
  size of the main, preview and update windows. If it still ends up the
  wrong size, Oleafly puts it back when the window is focused, resized or
  moves to a display with a different scale, and writes a line to the app
  log.
- Recording a shortcut no longer saves a character typed with AltGr, such
  as @ from AltGr+Q on a German keyboard, or on macOS with Option. Once
  saved, such a key made every @ you typed run the command. Shift with a
  letter or Space is no longer accepted as an editor key either, since it only
  types text. If you saved one of these keys before, reset that shortcut.
- Resetting Appearance now turns Math preview back on right away. Before, it
  stayed off until you restarted Oleafly.
- The IEEE Research Paper template placed its two author groups off center and
  printed a literal [1] after each name. Both groups now sit in one centered
  column with proper equal-contribution marks.

### Security

- Publish to GitHub no longer commits and pushes files that look like keys or
  passwords, such as `.env`, `*.pem`, SSH private keys or `credentials.json`.
  They stay in the project folder, and the dialog names them. If a file with
  such a name is already in the project's Git history, Oleafly asks before it
  creates anything on GitHub. Templates like `.env.example`, public keys and
  Keynote `.key` files are still published.
- A window can only start or control its own agents, terminals and language
  servers, and windows no longer hold permissions they never used.

## [0.4.3] - 2026-09-27

### Added

- The update window shows what changed in every version since the one you
  have, newest first, and loads older releases as you scroll. It says when
  each release came out, such as yesterday or 3 weeks ago, and hovering the
  date shows the exact time. Links in the notes open in your browser, and code
  snippets have a copy button.
- Help & About > What's new opens the full changelog inside Oleafly. It marks
  the version you are on and says whether you are up to date.
- Open any folder on your computer as a project and work on it where it
  is (#114). Use Open folder in the library, Cmd/Ctrl+Shift+O, the command
  palette, or File > Open Folder and Open Recent on macOS. Oleafly keeps
  builds, settings, checkpoints and chats in its own data folder, so nothing
  is added to your folder unless you ask for it.
- Oleafly works out which file is the main document of a folder you open.
  It reads `% !TeX root` lines, `.latexmkrc`, `typst.toml` and the files
  themselves. With one clear candidate the folder opens straight into the
  editor. With several it asks which one and remembers your answer. A folder
  without one opens anyway, and you can pick Set as main in the file tree
  later.
- A folder you open is restricted until you trust it. Git, the terminal,
  agents and shell escape stay off, and a banner offers to trust the folder
  or the folder it sits in.
- You can open folders from outside the app. On macOS, drop a folder on the
  Dock icon or use Open in Oleafly in Finder. It is in the Services menu
  right away and under Quick Actions once you turn it on there. On Windows,
  right-click a folder, or the empty space inside one, and choose Open with
  Oleafly (under Show more options on Windows 11). On Linux, Dolphin and
  Nemo get an entry, and Settings can add one for Nautilus. In a terminal,
  `oleafly open <folder>` or `oleafly .` opens the folder. Settings > System
  integration turns each of these on or off.
- The library lists opened folders next to your projects, marked External.
  A card says when its folder is missing, disconnected or can't be read, and
  Locate helps you find it again. Copy into library makes a copy you own,
  and Remove from Oleafly leaves the files where they are. Advanced filters
  has a Location filter for projects in Oleafly or external ones.
- A read-only folder opens for reading and compiling. Editing is switched
  off, and a change that can't be saved says so in one sentence instead of
  showing the system's error.

### Changed

- On Linux the app's program is now `oleafly-desktop`, and `oleafly` is the
  command-line tool. The .deb and .rpm packages install both. With those
  packages, typing `oleafly` on its own still opens the app, so existing
  launchers keep working, and so does the restart after this update.
- The update window follows your accent colour and theme, drops the
  separate hero banner, and keeps everything on one scrolling page. If an
  update fails, Try again retries it from the window.
- Notifications only appear for something you just did, and only once.
  Work that runs on its own, such as outline and index updates, the checks
  after you import a project, auto compile, language servers, downloads,
  checkpoints and proofreading, no longer pops up messages. Actions whose
  result you can already see, such as copying a citation, renaming or
  importing a project, or pasting an image, no longer confirm it with a
  message, and the copy buttons in the equation and reference tools say
  Copied instead. A message that repeats updates in place instead of
  stacking, and no more than four show at a time. A failed autosave or
  checkpoint still warns you, once per project. When an automatic compile
  fails for a reason you can fix, the preview shows the fix as a button, or
  the toolbar does when the preview is hidden.
- Setting up the language service is no longer a pop-up. Project info shows
  a Set up button, and a dot on its toolbar button tells you setup is
  waiting.
- The offer to install a project's pinned TeX packages now appears when a
  compile fails for lack of them, instead of every time the project opens.
- When a compile cannot download the TeX packages a document needs, for
  example while you are offline, the preview says so, and Oleafly compiles
  again by itself once the connection comes back. It used to show an error
  with a Compile again button and wait for you to press it.
- Spelling and grammar checks now start at `\begin{document}`. Words in the
  preamble, where a document sets up its packages and macros, are no longer
  flagged.
- The library is sorted by activity: the last time you opened a project or
  the last time its files changed, whichever is newer. The separate Recent
  row is gone.

### Fixed

- Spell check works for languages other than English. Words with accented
  or other non-English letters, such as Czech "papíru" or German "Größe", were
  split at those letters, and each piece was marked as a mistake. Choosing a
  suggestion then mangled the word. Dictionaries whose suggestions are slow to
  compute, such as Czech, French or Greek, no longer stop with "Offline
  proofreading timed out"; suggestions that take longer now load when you
  open the card (#203).
- Grammar checking only runs on English documents. With a Czech or German
  spelling dictionary it used to flag correct text, such as the Czech word
  "a", as grammar mistakes. Settings and Project info now say so.
- Changing a project's spell-check language in Project info takes effect at
  once. Removing a downloaded dictionary switches the projects that used it
  back to your app language, and a project whose dictionary is missing shows
  "Not checked" instead of retrying in the background.
- Words written with LaTeX accents, such as `Kate\v{r}ina`, are checked as
  whole words. File paths and options in commands such as `\includesvg` and
  `\svgsetup` are no longer spell-checked.
- A file changed on disk by an agent, the terminal or another editor is no
  longer overwritten by the copy open in Oleafly. You are asked to reload it
  or keep your version. Open files are saved before an agent starts and
  reloaded when it finishes.
- Switching between files keeps each file's undo history, cursor and scroll
  position, and a change made to the open file by an agent or git no longer
  moves the cursor to the top.
- Files with Windows line endings (CRLF) keep them when saved. Files saved in
  an older encoding, such as Windows-1250, say why they cannot be opened
  instead of doing nothing.
- Typing during a git pull or restore no longer undoes the pulled changes.
- Compile errors in files included with `\input{folder/file}` point at that
  file, and wrapped warnings about undefined references and citations keep
  their line numbers. Clicking in the PDF finds the right file when two files
  share a name.
- Typst labels and references with accented or non-Latin names, such as
  `<úvod>`, are recognised. Markdown heading links follow Pandoc's rules for
  headings with accents or the same title.
- Editing in Markdown Visual mode no longer rewrites the rest of the file.
  Comments, citations and footnotes you did not touch are saved as they were.
- Word counts include Chinese, Japanese, Cyrillic, Greek and other scripts,
  and Project info agrees with the word count window. File paths and
  options inside commands no longer count as words.
- Adding a word to the dictionary keeps Hindi vowel signs and Persian
  joiners. Typing `'` or `"` in LaTeX no longer inserts a second quote, and
  citation keys for new entries spell accented names with plain letters
  (Novák becomes `novak`).
- Going to a line in a long document, from the outline, a search result,
  a compile error or the PDF, now puts that line in the middle of the
  editor. It used to land up to a few rows off, and in a long book the line
  numbers next to it could end up shifted from their lines.
- The Mermaid to LaTeX converter now produces an image for every diagram
  it cannot turn into TikZ. Class, state, ER, requirement, mindmap, kanban,
  block and journey diagrams, and flowcharts with subgraphs, used to fail
  with a canvas error. The images are sharper too, about 2,000 pixels on the
  long side, and labels keep their bold, italics, colours, subscripts and
  superscripts.
- A compile that stops on a broken image now says which image and what is
  wrong with it, such as an empty or cut-off file or a web page saved with a
  .pdf name, and how to fix it. Before, Tectonic could stop with only a
  libpng error and no file name. This works in the app and in the `oleafly`
  command-line tool.
- Old copies of Biber no longer pile up after an update. Each Biber version
  unpacks into its own folder, and a copy that no Biber on your computer
  uses any more is removed after 7 days. That cleanup runs in the
  background when Oleafly starts, never during a compile.
- The Windows installer carries the Oleafly icon. The downloaded
  `-setup.exe` used to show the generic installer icon in Explorer, in the
  browser download list and on the permission prompt, because the icon for
  the installer is configured separately from the one for the app itself and
  had never been set. The installed app and the `.msi` were always correct.
  The installer's file details now also name the publisher, the copyright and
  the Oleafly website, and those show up in Add or remove programs.
- `%novalidate` now quiets the project diagnostics as well as the LaTeX
  checks. In 0.4.2 an environment opened inside a `%begin novalidate`
  region, or anywhere in a file marked `%novalidate`, was still reported as
  unclosed a moment after the editor had accepted it.
- The end of an assistant reply no longer goes missing. The last few words
  could reach the chat after the app had already marked the turn finished,
  which left a turn that said it had worked through its steps and showed no
  answer.
- Opening Settings > Skills no longer freezes the app for a few seconds on
  Windows. Working out which of your agents can share your skills ran on the
  thread that draws the window.
- Git commands that print a great deal, such as a diff of a large tracked
  file, keep the first 64 MiB of output instead of failing outright.
  Commands that go through every file of a large project, such as staging,
  committing, switching branches, merging and stashing, now get ten minutes
  before Oleafly gives up on them, up from two, because antivirus software
  that scans every file can make them slow without anything being wrong.
- A biblatex bibliography no longer makes the first compile wait for Biber
  to unpack itself again. Biber expands to about 250 MB the first time it
  runs, which takes 10 to 20 seconds, and it used to do that in the system
  temp folder, so it started over whenever that folder was cleaned, which on
  Linux usually means every restart. It now unpacks once into Oleafly's data
  folder and reuses it.
- Update checks and downloads use the proxy set in Windows or macOS settings,
  so updates work on networks that require one. If the Windows installer
  cannot be started, the update window now shows the error. Before, Oleafly
  restarted as if it had updated and came back on the old version.
- If an update fails to download or install from Settings or About, the
  error and the Try again button stay on screen. A progress update that
  arrived late used to switch the checker back to "Installing…" with a full
  bar and hide the error.
- Compiling while a project's document engine is still loading now waits
  and compiles as soon as the engine is ready. It used to stop with
  "Compile is disabled until the document engine is loaded."
- The compile log no longer shows the same LaTeX or package error twice,
  and Tectonic's own output, which is added to the end of a failed
  compile's log, is no longer counted as more errors. `! LaTeX Error`
  messages now carry their line number, and an error printed straight after
  an Info line is no longer merged into it and lost.
- Error marks in the editor and Go to PDF pick the right file when two
  files share a name or macOS stores a file name with decomposed accents.
  Clicking PDF text that comes from a file outside the project no longer
  jumps to an unrelated line in the file you have open.
- Clicking a word in the PDF selects the whole word in the source in Hindi,
  Thai, Hebrew with vowel points, Persian, and text with decomposed
  accents. It used to select part of the word, or part of an earlier one.
- Find and replace with Preserve case on keeps the replacement as you typed
  it when the match has no upper or lower case, such as Chinese, Hebrew or
  a number. It used to lowercase it. Replace no longer just moves to the
  next match in text with decomposed accents or ligatures, and `\n` and
  `\t` in the replacement insert a line break and a tab instead of the
  typed characters.
- In Emacs mode, `C-x C-l` lowercases the selected region. It used to
  uppercase it, like `C-x C-u`.
- The inline suggestion completes reference and citation keys that contain
  `:`, `-` or accented letters, such as `fig:results-plot` or `úvod`.
  Before, it looked only at the part after the last such character and
  suggested the wrong key or nothing.
- Citation completion and bibliography summaries show names and titles
  written with LaTeX accents as letters, such as Novák instead of
  `Nov{\'a}k`, and searching for "novak" finds them. `@string`, `@preamble`
  and `@comment` are no longer offered as citation keys.
- Commands named with non-English letters, such as `\výsledek`, which
  XeLaTeX and LuaLaTeX allow, are no longer reported as malformed. The
  outline, the index and completion read the whole name.
- The outline and the breadcrumb show section titles written with LaTeX
  accents as letters, so `\'Uvod` reads Úvod and `Stra\ss e` reads Straße.
  The breadcrumb also shows `\&` and `\%` as & and %.
- `\input`, `\includegraphics` and Typst image paths typed with accents
  find files whose names macOS stores with decomposed accents. Completion
  of labels, citation keys and heading links works for keys with combining
  marks, such as Hindi or Hebrew ones.
- In Typst, a URL such as `https://typst.app` is no longer read as the
  start of a `//` comment. The rest of the line used to turn grey, skip
  spell check and hide any label on it. Escaped characters such as `\$` and
  `\@` show as plain text instead of starting maths or a reference.
- Spell check in Markdown skips Pandoc attributes, such as the
  `{.underline}` the toolbar adds, heading ids like `{#sec:intro}`,
  `{width=80%}` and `::: {.note}` fences. E-mail addresses with accented
  letters are skipped in every format, and Markdown link and image paths
  written with `%20`-style escapes point at the right file.
- English spell check no longer marks `students'` as a mistake because of
  the apostrophe at the end, or a word in TeX quotes such as
  ``` ``word'' ```. Words typed with a curly apostrophe, such as don’t or
  Italian dell’anno, are accepted.
- Pasting from Word or a web page into a LaTeX file keeps non-breaking
  spaces as `~`, as in Czech `v~místě` or French `«~oui~»`. They used to
  become plain spaces. Empty filler paragraphs are dropped.
- Images you paste or drop in get file names and figure labels spelled with
  plain letters, so `údolí hora.png` is saved as `udoli-hora.png`, and
  `řeka.png` gets the label `fig:reka` instead of `fig:eka`. An image named
  in a script with no Latin spelling, such as Cyrillic or Chinese, gets a
  name with the date and time.
- A figure pasted in Markdown Visual mode is saved as a Markdown image,
  `![caption](path)`. It used to be written into the file as HTML.
- In Markdown Visual mode, the tooltip on a misspelled word and the labels
  read by screen readers use the interface language. They were always in
  English.
- When you import a document as a Markdown or Typst project, the notice
  after the conversion names that format. It always said LaTeX, whatever
  you chose.
- In Settings > Downloads, a font or template pack that is downloading
  keeps its progress when you close and reopen Settings, and a second
  download cannot start until it finishes. A failed download or removal
  says what failed in a plain sentence instead of showing the raw error.
- Clicking twice no longer runs an action twice. Create project and Refine
  with AI in PDF import, Fork in the Library, and saving a diagram as a new
  project could each make two projects. Clearing the Recycle Bin or
  deleting all projects in Settings could start again after you closed and
  reopened Settings.
- In the assistant's research results, Open source only appears when the
  result has a link to open. It used to appear on every result and show an
  error when there was no link.
- Compiling from a file with `% !TeX root = thesis.tex` failed with "The
  main document changed". It now builds the file the comment names.
- Markdown to PDF on Windows no longer leaves a `media-...` folder in the
  project when the Windows temp folder has a shortened name, such as
  `C:\Users\JOHNSM~1\AppData\Local\Temp`.
- Listing projects, drawing thumbnails and exporting no longer create an
  empty `.oleafly/build` folder in projects that were never compiled. One
  unreadable subfolder no longer empties the file tree.
- Opening Oleafly while it is already running brings the open window
  forward instead of starting a second copy.
- If the interface crashes, you can still close the window.

### Security

- Updated prosemirror-view, the editing library behind Markdown Visual
  mode, from 1.42.2 to 1.42.3. It fixes a security advisory about crafted
  HTML pasted into the editor (GHSA-c8x8-7fp4-3x9w).
- The GitHub token is only sent to github.com. Git used to offer it to any
  HTTPS host a repository pointed at.
- Linking a GitHub repository no longer replaces an existing remote without
  asking, and Oleafly no longer creates a repository inside another one.
- Background Git reads no longer run programs that a repository's own
  configuration names, and the LaTeX language server no longer runs a
  project's `.latexmkrc` when it starts.

## [0.4.2] - 2026-09-20

### Added

- Source Control brings everyday Git work into one panel: staged and unstaged
  files, file and bulk actions, commit title and description fields, amend,
  push and sync choices, stash and apply, branch and remote actions, a commit
  graph that can restore the project files to any earlier version, and merge
  conflict resolution. Saved checkpoints remain in Versioning.
- Explorer stacks the file tree, Outline, and Structure into collapsible,
  vertically resizable sections. Each tree can expand or collapse in one
  click, and the layout is remembered between visits.
- The LaTeX editor closes sized math delimiters as you type them. A `(` after
  `\left` brings its `\right)`, and the `\bigl`, `\Bigl`, `\biggl`,
  `\Biggl` and symmetric `\big` families behave the same way. Autocomplete
  offers the named delimiters too, so picking `\left\langle` writes
  `\right\rangle` with it. `\middle` and `\bigm` stay unpaired, because a
  separator has no partner, and so does a lone `\big|`. Backspace on an empty
  pair clears both sides. Typing the closing glyph steps over the closer the
  editor wrote, an inner `(a+b)` keeps its own parenthesis, and spelling out
  `\right)` yourself replaces the pending closer instead of doubling it.
- Environments that take arguments now complete with them, so
  `\begin{alignat}` arrives as `\begin{alignat}{2}`. The same goes for
  `array`, `tabularx`, `minipage`, `thebibliography`, `list`, `picture` and
  several others.
- Visual mode for LaTeX now runs inside the source editor. Headings, math,
  footnotes, theorem-like environments, coloured text, lists, quotes,
  citations, figures and tables render in place, and the markup for whatever
  the cursor is in comes back as source so you can edit it there. The `.tex`
  file is the only copy, so line numbers, folding, find and replace,
  spelling, grammar and compile diagnostics keep working, and every toolbar
  action writes plain LaTeX in either mode.
- The preamble collapses into a bar at the top of the document that expands
  in place, `\end{document}` becomes an end-of-document bar, and a breadcrumb
  above the editor names the file and the sections around the cursor. Click a
  crumb to jump to that heading.
- Tables render as a grid. Select a cell and a toolbar appears above it for
  rows, columns, alignment, border styles including booktabs, captions,
  labels, header rows and merged cells.
- The math preview shows the rendered equation the cursor is in, in both
  modes. It can be hidden until you leave the equation, or switched off in
  Settings > Appearance > Editor.
- Paste formatted text or an image into either mode. Rich text becomes
  LaTeX; an image is saved into the project and inserted as a figure.
- Insert figure opens a dialog to choose or import an image and set its
  width, caption and label, and the edit button on a rendered image reopens
  it to swap the file or change the width.
- BibTeX files now edit like the rest of the project. Typing `@` at the start
  of a line offers the entry types and writes the whole entry out, a line per
  required field, with the caret in the key. Field names complete from the
  fields that entry type takes. The checks run while you type rather than
  waiting for the project index, so a missing required field, an unknown
  entry type, a repeated field or a year that is not four digits shows up
  straight away. `\bibliographystyle{` completes the usual styles, including
  `plain`, `unsrt`, `plainnat`, `IEEEtran` and the REVTeX families.
- Generated or hand-tuned source can opt out of the syntax check.
  `%novalidate` alone on a comment line silences the LaTeX check for the
  file, and `%begin novalidate` with `%end novalidate` silences a region: the
  text inside is not read, so an environment opened in there is never
  reported as unclosed. `.bib` files use `%%novalidate` for the same thing.
  Compile errors, spelling and grammar checking are untouched.
- The source editor can run Emacs keybindings as well as Vim. Settings >
  Appearance > Editor now offers Default, Vim or Emacs. In Emacs mode `C-s`
  and `C-r` open the search panel, `C-x C-s` saves, `C-a` and `C-e` move to
  the ends of the visual line, and `C-k` kills to the end of it.
- Editor appearance also has tab size (2, 4 or 8), line height (compact,
  normal or wide), and a switch for wrapping long lines.
- Case change, duplicate line or selection, delete line, add cursor above or
  below, go to line and toggle comment now have default keys. The case,
  duplicate and delete commands are in the command palette too.
- Settings > Shortcuts > Editor lets you remap those editor keys. Record a new
  chord, clear one with Backspace, reset a row, or reset the section. A chord
  an application shortcut already owns, or one the operating system reserves,
  is refused with the reason. The shortcut reference lists whatever you set.
- Spell checking in more than sixty languages. Five packs still ship with the
  app; picking any other language downloads it once, checks it against its
  published checksum, and keeps it so it works offline afterwards.
- A spell-check language per project. Set it in the Project info panel to
  override the app-wide dictionary for one project. The choice is stored with
  the project and survives reopening.
- A Dictionaries tab under Settings > Downloads: what you have downloaded,
  how much space it uses, and a way to remove it.
- The interface is available in nineteen more languages: German, French,
  Spanish, Italian, Dutch, Brazilian Portuguese, Polish, Russian, Ukrainian,
  Turkish, Czech, Danish, Swedish, Norwegian Bokmål, Finnish, Romanian,
  Japanese, Korean and Traditional Chinese. Pick one under Settings > General,
  or leave the setting on the system language. Plural forms follow each
  language's own rules, and the installer speaks the same languages.
- Join our Discord at the bottom of the Settings sidebar, and a Discord row in
  Help & About and the About window that shows how many community members are
  online. The count is fetched only while those two views are open, and never
  in offline mode.
- Markdown files have a Both view beside Code and Visual. Stacked puts the
  preview below the source, Split puts it alongside, and each project
  remembers the arrangement and where the divider sits.
- Projects reopen the way you left them: the view, sidebar and split sizes,
  whether the assistant is open, the detached preview's size and position, and
  your place in the PDF.

### Changed

- Community in Help & About is now Discord and X, and it sits above the
  citation card. Questions, bug reports and ideas go to Discord, so the GitHub
  Discussions and Issues rows are gone. Report a crash still opens a GitHub
  issue prefilled with the recent log.
- Vim mode now takes priority over regular editor shortcuts, shows whether the
  editor is in Normal or Insert mode, keeps Tab available for moving focus in
  Normal mode, and supports `:w` for saving.
- Source editor lines and Outline entries have more room to breathe. Panel
  notices now use the same understated icon and in-app tooltip treatment as
  the rest of the workspace.
- Checking for local agents now shows progress immediately, keeps the current
  list in place during a refresh, and explains empty or failed checks. The
  citation fallback dialog is also wider, so BibTeX is easier to read.
- The spelling dictionary list groups languages by name and shows which are
  ready and which still need a download.
- The tour picker lists Getting started and Your workspace only. The Research
  workspace, Settings, AI Assistant and Diagram Composer tours are switched
  off for now.
- Focus rings and outlines are gone from every control in the app. Focus and
  selection show as a background tint or a border colour instead.
- The visual editors for LaTeX and Markdown are no longer an experiment, and
  their switch in Settings is gone. New projects still open in Source, and a
  project you left in Visual stays there.
- The toolbar keeps Source, Split and PDF centered, clear of the macOS window
  buttons and the Windows caption buttons, and shortens the project name
  before it runs into them. As the window narrows, actions move into a More
  actions menu one at a time, while Terminal and the assistant stay put.
- The detached preview window has its own Recompile button, compiles your
  unsaved edits, and keeps the logs and PDF controls until you close or dock
  it.
- Switching projects closes the terminal.
- Explorer, Outline and Structure take less room and flicker less. Hidden
  actions no longer reserve space in the section headers, the empty Outline
  message stays inside its pane, and Structure keeps showing the current tree
  while it refreshes in the background, with no loading message or
  notifications.

### Fixed

- Files Oleafly manages are read-only in the editor: `project.json` at the
  project root and anything under `.git` or `.oleafly`. A notice above the
  text says why. Editing `project.json` used to leave a file that could not be
  saved, so going Home or opening another project stopped at "one or more
  files could not be saved" with no file named and no way past it. When a save
  still fails on the way out, the dialog now names each file with the reason,
  brings the first one to the front, and offers Stay or Discard changes and
  leave. The quit dialog lists the same files.

- Picking a brace delimiter from autocomplete wrote invalid LaTeX. `\left\{`
  came out as `\left{`, and the backslash went missing from every `\bigl\{`
  and `\Biggl\{` suggestion as well.
- ISBN lookups keep working when OpenLibrary's books endpoint is unavailable,
  by reading the edition record and a search hit instead. Author names from
  OpenLibrary now land in BibTeX as written, so `Ian Goodfellow` no longer
  becomes `Ian, G.`.
- Ctrl-/ in the source editor used to toggle the comment and open the
  shortcut reference at once. It now only toggles the comment; anywhere else
  it still opens the reference.
- The toolbar no longer overlaps itself in small windows or with larger
  interface text, and preview controls that move into the menu no longer cover
  the Logs button. A detached preview keeps its controls while it starts up.
- Zooming a scrolled PDF no longer re-renders every page on each step. Pages
  stretch while the zoom changes and sharpen once it settles, so a pinch stays
  smooth.
- Visual table edits preserve cell text when Tab adds a row and keep line
  breaks inside LaTeX command arguments.
- Applying a stash reloads changed files even if Git cannot restore an
  untracked file. The error remains visible.
- A delayed spelling-language response no longer changes the language of
  another project opened while the request was pending.
- Visual table cells keep Japanese and Chinese IME composition active until
  the text is confirmed.
- Editor shortcut recording detects equivalent Ctrl bindings on Windows and
  accepts function keys without Ctrl or Meta.
- Figure previews resolve differently capitalized paths when the project
  filesystem supports them.

## [0.4.1] - 2026-09-12

### Added

- Tools now includes a reference workspace for building citations and full
  bibliographies. It formats APA, MLA, Chicago, IEEE, Harvard, Vancouver, AMA,
  and ACS styles on the device, accepts structured details or BibTeX, compares
  styles side by side, validates entries, and saves `.bib` files without
  creating a project. DOI, arXiv, ISBN, and PubMed metadata lookups use their
  public catalogs when online; manual editing and formatting remain available
  offline. Find Citations brings the existing multi-index search and document
  scan into the same section.
- Two-pane tools now have a draggable, keyboard-accessible divider. Each tool
  remembers its desktop layout, while narrow windows continue to stack the
  panes for easier reading.
- The interface is available in Simplified Chinese. Settings > General gets a
  Language setting (System default, English, 简体中文). Changing it applies
  right away in every window, including the native menu and dialogs, with no
  restart. Document content, spellcheck and proofreading settings are
  unaffected.
- Tools now opens as a full page, with 22 converters grouped alongside the
  existing research and writing tools. Each converter is also available from
  the command palette. Ad hoc conversions show the result immediately, with
  copy or download actions and a project option only where the result can be
  edited as a document.
- Local converters now cover LaTeX, Typst, Markdown, HTML, Word, spreadsheets,
  PDFs, images, equations, Mermaid diagrams, and saved arXiv source archives.
  Pandoc ships with the desktop app, while image and scanned-PDF transcription
  uses a vision model in Ollama. Entering an arXiv ID is the one converter path
  that needs a network connection; a saved source archive works offline. The
  detected main LaTeX file is shown with syntax highlighting.
- Typing `$`, `\(` or `\[` in the source editor inserts the closing
  delimiter. Typing `$` again at the end of a formula steps over it, brackets
  pair inside inline math, and an empty `$$` becomes display math. Completing
  an environment inserts the matching `\end`, a list starts with `\item`, and
  figure and table skeletons are offered. Enter at the end of an unclosed
  `\begin` line closes the environment. Enter on an item continues the list,
  including description labels and nested lists, and Shift+Enter gives a plain
  newline. Two toggles in Settings control the math and environment behaviour
  under the existing auto-close switch.
- Grammar diagnostics show Harper's own message and rule name. The card lists
  its actions as icon rows: Ignore in this project, Ignore everywhere, Ignore
  for now, and Turn off rule for grammar findings. Rules that misfire on
  academic LaTeX are off by default. Settings lists the disabled rules and the
  project's suppressions and lets you turn any rule back on.
- Every accessibility finding in Preflight cites the standard it is measured
  against: PDF/UA-1, PDF/UA-2, Matterhorn and WCAG 2.2. The compiled PDF is
  checked for the XMP title, DisplayDocTitle, the Suspects flag, untagged
  content, link descriptions and a PDF/UA claim the file does not meet. The
  Accessibility card reports how many machine-checkable PDF/UA-1 rules it
  verified and says this is a subset check, not a conformance statement.
  Accessible export preparation is offered only when the LaTeX Project's
  tagging data says the document class and packages can be tagged.
- When a compile fails on the built-in engine, the diagnostic names the cause:
  a class that forces hyperref's pdftex driver, an EPS image, a style file the
  bundle does not carry, or a package download that failed. The driver and
  EPS cases offer a switch to pdfLaTeX on system TeX with a recompile, the
  missing package offers that switch followed by the install, and the failed
  download offers a retry.
- The package list in Settings shows packages installed in your personal TeX
  tree next to the system ones.
- Settings, Help & About shows a ready-to-copy BibTeX entry for citing Oleafly
  in a paper, with a copy button. The README carries the same entry in every
  language, and CITATION.cff is current, so GitHub's Cite this repository
  button matches.
- A conversion registry now drives the Import and Export menus. Word, Markdown, HTML, and
  Typst files can be imported as LaTeX, Markdown, or Typst projects; LaTeX and Markdown
  projects export to Typst; Typst projects export to Word, HTML, Markdown, and LaTeX. The
  full route table is generated into docs/conversion-matrix.md with
  `pnpm gen:conversion-matrix`.
- HTML exports carry MathML equations, and Preflight now suggests exporting an HTML copy
  when a document contains math, since screen readers need MathML to read equations
  reliably.
- Equations can be saved as SVG or PNG images from the editor context menu and the
  equation tool. MathJax renders them locally; no content leaves the machine.
- Spreadsheets import as tables. A CSV, TSV, or XLSX file becomes a booktabs LaTeX table
  or a Typst table, with every LaTeX- or Typst-special character escaped, inserted at the
  cursor or copied to the clipboard. Closing during a read leaves the picker ready
  when reopened, and a successful clipboard retry clears the previous error.
- The reference library gained a cleaner. Preview citation-key changes and DOI
  duplicates whose fields can all be preserved. Similar titles and conflicting
  metadata stay in the library for review. Applying updates supported citations
  and bibliography links, checks that the saved files still match the preview,
  and backs up the originals before writing. Comments and BibTeX string definitions
  are preserved; large previews show the first 500 lines of each version. Nested
  source files are supported on Windows as well as macOS and Linux.
- Add citation recognizes ISBNs (looked up on OpenLibrary) and PubMed ids (NCBI), alongside
  DOIs, arXiv ids, and title searches. An arXiv paper's LaTeX source can be imported as a
  new project from its id.
- Statistics calculators for p-values, sample sizes, and confidence intervals are in the
  Tools panel, computed locally. Proportion intervals use Wilson's method, so zero
  successes still produce a useful interval. Editing inputs clears the previous result.
- Statistics, Symbols, Writing Generators, table import, and reference cleanup
  use the LaTeX Preview layout, with separate input and preview panes. Statistics
  can copy a labeled result report. Symbols previews the selected command and
  keeps the project open for insertion at the cursor.
- Writing generators for abstracts, summaries, paraphrasing, and thesis outlines hand a
  grounded prompt to the assistant, which reads the open document and is told not to add
  claims the draft does not contain. Review the prompt and add instructions before
  generating. Opening the tool keeps the project and editor selection available;
  provider setup opens above the tool when needed.
- Settings, Citation Search has a field for an OpenAlex API key. OpenAlex made keys
  mandatory in February 2026; without one, searches still work but from a small shared
  daily pool.

### Fixed

- Grammar checking no longer stays off for the rest of a session after Harper
  fails on one sentence. The checker is rebuilt on the next pass and the
  failure is written to the console once. The BoringWords rule is switched
  off and removed from Settings until Harper fixes the crash it causes on
  common words such as "very". The toast about a partial proofreading pass is
  gone; the Project info panel still shows what each pass found.
- Table import reads only the spreadsheet chosen in the app's own file dialog,
  and creating a project from a conversion no longer blocks other requests
  while large files are written.
- Saved arXiv sources that contain one gzip-compressed TeX file now open in the
  converter instead of being rejected as a damaged tar archive.
- Importing a reference library, or inserting a citation into a project
  without a bibliography, shows the new `.bib` file in the file tree and the
  Citations panel right away instead of after reopening the project.
- Bibliography files declared with `\addbibresource` or `\bibliography`
  resolve the way TeX and Biber resolve them, and a declaration that points at
  a missing file is reported on that line.
- A stale bibliography no longer disables the pinned Biber. The compile reruns
  Biber whenever the engine did not write the `.bbl` itself, and Biber's own
  messages, including a `.bib` file it could not find, appear in the compile
  log and the diagnostics.
- Pasting LaTeX no longer paints a document-wide "Not in dictionary"
  underline. Readability rules that trip on masked markup are off, findings
  that cross masked markup are dropped, and Ignore always does something.
- On a TeX Live one release behind the package repository, package searches
  read the local database first and say when a remote lookup needs a newer
  TeX Live. Installs into a system tree you cannot write to fall back to your
  personal tree, and a failed install shows the installer's own message.
- The CLI bridge confirmation dialog appears above Settings and shows npm's
  error text when an install fails.
- System TeX compiles run with TeX Live's restricted shell escape, so
  templates that convert EPS figures compile without granting full shell
  access.
- Imports keep the selected file and show errors in the dialog so failed attempts can
  be retried. The library's Import menu also accepts arXiv links.
- Document exports save pending edits first and stop if the open project changes.
  Export destinations inside the source project are rejected to protect its files.

## [0.4.0] - 2026-09-07

Before updating from 0.3.13, save your work and close any open projects. The
safer update workflow in this release takes effect after 0.4.0 is installed.

### Added

- An agentic assistant that can inspect project files, make edits, run approved
  commands, and delegate work to subagents. Approval modes control which actions
  need your consent.
- Plan mode lets you review and revise a plan before the assistant starts work.
  Step status stays visible during the run, followed by a completion summary.
- Saved Checkpoints capture changed project files after a successful compile,
  in the background and separately from Git. The Versioning window brings Git
  History and Saved Checkpoints together, with file inspection, restore, labels,
  deletion, storage details, and password-encrypted history export and import.
- A project terminal that starts when the project opens, with up to ten shell
  sessions. Tabs can be renamed, coloured, and closed individually or in groups.
- Model capability badges and trust states, plus a first-use tool check. Models
  that cannot use tools remain available for ordinary chat.
- Ollama status in Settings, with an action to start it when it is installed
  but not running.
- System appearance mode follows the computer's light or dark setting. The
  appearance control uses the same choices throughout the app.
- Separate title and description fields for Git commits, with clearer guidance
  for connecting a remote or GitHub repository.

- Settings, AI Assistant now has an editor for approvals.toml, the file
  behind the Custom approval mode, with TOML highlighting, a plain
  explanation of the format, the open project's id, and validation on
  save. The tools list under Instructions is a table grouped by area
  that says what each tool does and when it asks first.
- A rendered figure now shows up in the chat. Every preview_figure,
  load_image and verify_pdf_pages call keeps its image on the tool card,
  and the final figure of a reply sits above the folded steps with a
  Figure / TikZ toggle, Copy code, and Save to project, which writes the
  source (or the image) under figures/ without overwriting an existing
  file.
- The chat composer highlights a `/skill-id` that matches an installed skill
  and an `@path` that matches a project file or folder, and typing `@` opens a
  fast picker over the project tree. A mentioned file travels with the
  message as an attachment and a mentioned folder sends its listing, so the
  assistant does not have to read them first. Both show as chips in the
  transcript, which now keeps what you typed rather than the directive line.
- Markdown files in any project get the Markdown toolbar with Code and Visual
  modes, whatever engine the project compiles with.
- Visual mode inserts real links, images and tables: the link and image
  buttons ask for a URL or file, and the table button builds a table with a
  header row.
- A Markdown tab under Settings › Engines shows whether pandoc is installed
  and can fetch it ahead of the first compile.
- The editor settings button sits pinned at the right end of the file tab bar.

- Terminal color palettes: One Dark, One Light, Dracula, Catppuccin Mocha and
  Latte, Tokyo Night, Nord, GitHub Dark, Solarized Dark and Light, plus a
  "Match app theme" default that follows light and dark mode.
- Settings shortcuts where they are needed: a gear on the terminal tab strip,
  the editor toolbar, the PDF preview toolbar and the assistant header, each
  opening the matching settings page directly.

- A bundled research skill pack for the AI assistant: an Oleafly research
  loop that plans a project's literature, authoring, figures, review, and
  submission work, plus vendored literature-search, writing, statistics, and
  slide skills from Scientific Agent Skills (MIT, K-Dense Inc.). See
  [Skills](docs/Skills.md).
- Type `/skill-id` in the chat composer to run a skill directly for that
  message. Every skill appears in the slash menu, on or off.
- `read_skill_file` and `show_location` tools, so a skill can point past its
  own instructions to a reference file it ships with, or to a spot in your
  project and its compiled PDF.
- A domain shelf of extra skills under Settings › AI › Skills, installed on
  demand from `cdn.oleafly.com` and cached for offline use.
- Skills can be turned on for a single project as well as device-wide.
- Skills written in Oleafly can be shared with other coding agents on the
  same computer (Claude Code, Codex, Cursor, Gemini) through a linked skills
  folder, from a switch in Settings.
- Skills over MCP: `list_skills`, `load_skill`, and `read_skill_file` are
  available to any connected external client, not only the built-in
  assistant.

- A Research workspace tab in the left rail, in beta. Describe a piece of work,
  choose the agent and model that should do it, and start from a blank task or
  from Literature review, Evidence audit, Analysis, Manuscript revision or
  Response to reviewers. Each task runs on its own copy of the project, so
  nothing reaches your manuscript until you have read the result. A queued task
  can be edited, cancelled, retried or deleted.
- Opening a research task shows the run in order under Activity, with messages,
  reasoning and each tool call beside its result. Review lists a diff per
  changed file with a checkbox on each, so you apply the ones you want and
  discard the rest. Files still waiting appear under Task outputs in the Source
  Tree with a Review button.
- Linked folders. Point a project at a dataset, a reading folder or an analysis
  folder that lives elsewhere on disk and it stays where it is. Each link takes
  a label and a role of References, Data, Analysis or Manuscript. Links are read
  only, so Oleafly never writes to them, and the assistant can list, search and
  read them.
- The assistant can run on a coding agent already installed on your computer
  instead of your own model keys, through that agent's account. A switch in its
  header chooses between them, and the CLI Agent side is in beta. Fourteen
  agents are in the catalog, including Claude Code, Codex CLI, Gemini CLI,
  Cursor and OpenCode.
- Settings, AI has an Agents tab. Each agent says whether its command line tool
  is present, shows the path and version found, gives the command to sign in,
  and installs what it needs in one click. You can also search the agent
  registry or paste a definition for one Oleafly does not ship.
- Typing @ in the chat composer lists your models and installed agents as well
  as files. Mentioning one hands that part of the work to it, and its card
  carries the whole answer and opens its own transcript.
- A usage report behind the chart button in the assistant header. Pick a date
  range, filter by project, agent, provider, model and session, and read daily
  token use, tables per project and model, and session rows with a cost
  estimate. The report exports to CSV, and subscription or local providers
  count as plan use rather than API list price.
- A per project spend limit under Settings, AI. The card shows what has been
  spent so far, warns at 80 percent, and pauses runs once the limit is reached.
- The Draw tab reads the TikZ in the file. Drawings created by Oleafly remain
  editable, including those saved in 0.3.13. Imported or hand-written files
  that Draw cannot preserve get a partial, read-only canvas preview; Code
  remains available for editing the full source.
- Typst files get the same formatting toolbar LaTeX and Markdown have, with
  bold, italic, headings, lists, links, images, math and search.
- An in app browser, off by default under Settings, Experimentation. Turning it
  on adds the browser and lets the assistant click and type in it. You can
  choose the search engine and home page, and import cookies from a browser you
  are already signed in to.
- Chat history is searchable by title and message text.
- Reset to defaults, per settings section, so one area can be restored without
  touching the rest.

### Changed

- New projects initialize a Git repository in the background by default, with
  a local commit identity ready to use. This can be turned off in Settings;
  commits remain under your control.
- Project source reads, document statistics, and assistant context retrieval
  use fewer calls to the native backend. Bibliography indexing does less work
  up front, and word diffs handle large changes more efficiently.
- Split diffs have a visible, draggable divider. PDF preview opens at fit to
  width, and the editor's fold gutter takes less space.
- Dock buttons and the References panel use shared layout controls. The toolbar
  shows the active appearance setting.
- Newly discovered skills are enabled when first found.

- Typing a slash word that matches no command or skill no longer shows an
  empty "No matching commands" menu; the text is sent as written.
- The terminal renders Nerd Font icons and emoji correctly: Powerlevel10k,
  Starship, eza and similar tools line up, whichever Nerd Font is installed.
  Shells start with truecolor and a UTF-8 locale advertised, and busy output is
  drawn on the GPU when available.

- No limit on how many skills can be turned on at once.
- `load_skill` now returns a skill's absolute folder path and its file list
  along with its instructions, so a skill can point the assistant at its own
  reference files and scripts instead of describing them in prose.
- A message steered into a running turn stays in the conversation as its own
  "Steered" entry, and the reply to it starts a new message instead of running
  into whatever came before, so the next turn sees it too.
- The Figure button is gone. Ask for a diagram in the ordinary chat instead and
  the assistant draws it, looks at the render, and inserts it at your cursor.
  This works in any LaTeX project whose engine can compile a figure by itself.

- New project asks how the work begins before anything else, with three cards:
  a research project, a manuscript you already have, or a template. Choosing a
  research project previews the files and the first task before writing
  anything. Importing has its own dialog, with local sources kept apart from
  GitHub.
- Tool calls and reasoning in the chat are plain rows rather than boxes, with
  the output under a left rail and an Approved or Rejected badge once you have
  decided. Research task activity uses the same rows.
- Skills turned on for the device are available to research tasks and to agents
  connected over MCP, unless a project turns them off.
- The MCP import button says what it reads, the server definitions already on
  this machine, and an empty server list explains how to add one.

### Removed

- The six built-in one-paragraph skills research-authoring, research-review,
  research-citation, research-publish, conduct-research, and ai-figure.
  What they covered is now part of the assistant's always-on research rules
  and the bundled skill pack, not a skill you had to remember to turn on.

- Version labels in Git History. They lived in a file Oleafly maintained beside
  the repository and took an exclusive lock to write. The tab is a plain commit
  list now, with the commit subject as the title.

### Fixed

- Updated text-editing and URL-decoding dependencies to address two security
  advisories involving untrusted attributes and malformed URLs.
- Updates finish downloading and verifying before the main window saves your
  files. Installation waits for active work to stop and saves to finish, including
  on Windows, where the installer can exit the app immediately. Failed saves
  prevent installation; stalled downloads stop with an error and a release link.
  If installation fails, interrupted research tasks can be retried and CLI
  agents remain available after shutdown finishes. The built-in assistant also
  accepts new requests after a failed update. Background shutdown has its own
  time limit, so it does not use up the time reserved for saving.
- Concurrent update checks share their result instead of reporting a pending
  check as “up to date”. Test and development builds skip automatic checks.
- A large paste into a busy terminal no longer blocks the app. Pending input is
  bounded and ordered, and shutdown keeps draining output on macOS, Windows,
  and Linux, including when a paste is still being written. Oversized pastes
  explain the 4 MiB limit before sending any text to the shell.
- Windows terminals can start while hidden and close without waiting for a
  cursor-position reply from the interface.
- Drawings generated by 0.2.6 remain editable. Their source is upgraded only
  when you edit them; customized source stays in a read-only preview.
- Assistant command timeouts still apply when a command closes its output streams
  before it finishes.
- Files in unsupported text encodings are kept out of editable buffers. Opening
  a legacy bibliography can no longer replace accented characters and autosave
  the damaged text; the message explains how to prepare a UTF-8 copy. Citation
  imports stop when an existing bibliography or document cannot be read.
- Checkpoints preserve decomposed Unicode filenames used on macOS. Unreadable
  files, unsupported paths, and incomplete captures produce a notice instead of
  a checkpoint that silently omits them. If a file disappears during capture,
  Oleafly retries the complete capture once. Normal cancellation stays quiet.
- Terminal output is retained while its pane is hidden, and the terminal waits
  for a visible pane before initializing its display.
- Windows caption buttons remain visible at narrow window widths.
- Math-preview errors stay inside the preview instead of disrupting the editor.
- Tooltips open on keyboard focus and describe the control they belong to.
- The appearance picker handles clicks reliably, including clicks without
  pointer events. Model refresh stops spinning once it has finished.
- An expired CLI-agent login now shows sign-in guidance.
- Closing or leaving the assistant flushes its pending chat save.

- Steer now on a queued message waits until the run has actually started.
  A quick click used to fail with "The running turn could not be steered"
  and the message went out as a separate turn once the run ended.
- Source control lists every file inside a new folder, nested folders
  included, instead of one folder row with an empty diff. Staging and the
  diff view work per file, the way they do for files at the top level.
- Approving a shell command in the chat no longer opens a second system
  dialog asking the same question. The card in the chat is the approval;
  project deny rules and the one time run token still apply.
- Inserting a link, image or table in Visual mode no longer writes Markdown
  syntax into the source behind the visual document, which produced run-on
  text like "Column 1Column 2Column 3link text".
- The Project Info button is hidden on Markdown files that are not the
  project's compiled document.

- The terminal tab strip no longer stays dark when the app is in light mode.
- Long project names on library covers wrap and end with an ellipsis instead of
  being clipped.
- Compile log entries only show an expand chevron when there is an excerpt to
  reveal, and the "Open" link no longer disappears when an entry is collapsed.

- "Steer now" stays disabled, instead of silently doing nothing, until the
  run it would steer has actually started.
- While a steer request is in flight, its chip says "Waiting for a safe
  point in the run" instead of sitting there with no feedback.
- Steering a message into a turn that had already finished no longer shows an
  error toast for something that worked fine: it is sent as the next turn
  instead, and the queued message says so.
- A "Steered" chip left behind by a stopped or failed run is cleared instead
  of lingering as if the message had gone through.

- Editing a custom provider's base URL no longer demands the API key back
  first. The saved key stays in place, and the dialog notes when it will be
  sent to the new address.

- Leaving a project for the library no longer freezes the app on Windows.
  Closing the project shut its shell down on the thread that draws the window.
- The library no longer freezes while a project is busy. Listing projects waited
  on each project's lock with no time limit, so one project saving a checkpoint
  stopped every later action, on unrelated projects too.
- The PDF builds when a project opens even when no editor tab holds the main
  document. In a preview only layout, and after clicking any other file in the
  Source Tree in split view, the preview used to sit on "Waiting to compile the
  current revision" and never move.
- The Getting started tour can be finished. The template step swallowed every
  click on the template grid, leaving Skip as the only way on, and its tooltip
  sat on top of the templates it had just asked you to choose from.
- A dialog that has just closed no longer swallows the next click. After you
  created a project the chooser left an invisible layer over the workspace, so
  the first click at the editor, the tree or the toolbar went nowhere.
- A guide shown over a dialog is usable. Its Next, Back and Skip buttons did
  nothing while the card sat over the dialog it was describing.
- Opening a hand written .tikz file no longer rewrites it on the way in.
- Keystrokes typed while a terminal is still opening are held and sent once the
  shell is live. On Windows this also fixes a terminal that started with no
  prompt at all.
- Dragging the terminal divider to the bottom of the window and back up reopens
  the terminal, instead of leaving a tall empty panel with no way back.
- Reading settings, seeding the starter personas, exporting a PDF and setting a
  project colour no longer pause the window while they run.
- Reopening a chat with a long reply, or switching theme with one open, no
  longer locks the interface for a second or more.
- A Mermaid diagram whose labels contain a line break renders instead of showing
  "Unable to render diagram."
- Saving one provider in Settings, AI keeps the keys of providers that changed
  while the page was open. If the settings cannot be read, the key you typed
  stays in the box and nothing is written.
- The accent colour picked in Appearance survives a switch between light and
  dark.
- Starting a terminal or assistant process no longer leaves a project briefly
  locked after an operation has finished.


## [0.3.13] - 2026-08-29

### Fixed

- Undo and redo survive a compile on Windows. Clicking Compile took keyboard
  focus out of the editor, and the button disabling itself for the build then
  dropped that focus entirely, so Ctrl+Z reached nothing afterwards. Buttons in
  the LaTeX and Markdown toolbars took focus the same way and no longer do.

## [0.3.12] - 2026-08-25

### Fixed

- TinyTeX setup accepts the safe directory and symlink permissions in the
  pinned release archives. On Windows it also finds TeX Live's `tlmgr.bat`, so
  a finished download no longer falls back into the resume loop.

## [0.3.11] - 2026-08-24

### Added

- Gemini thought summaries stream into the reasoning panel while a response is
  active, then render as readable Markdown when the response is complete.

### Changed

- Supported AI model catalogs, defaults, and pricing metadata have been
  refreshed across OpenAI, Google, Anthropic, Z.AI, Groq, DeepSeek, xAI,
  Perplexity, and Ollama. Locally installed Ollama models are no longer hidden
  by the bundled allow-list.
- AI tool results and reasoning details use clearer, structured rendering in
  the chat transcript.

### Fixed

- Gemini 3 tool loops preserve each function call's encrypted thought
  signature and replay it on the exact response part required by Google's API,
  preventing follow-up requests from failing with a 400 error.
- Non-streaming Gemini completions exclude private thought summaries from the
  visible answer.
- Native project tools unwrap their MCP response envelope before returning
  content to the model, reducing duplicated JSON and wasted context.
- Local and loopback AI endpoints receive the longer local-model timeout even
  when they use authentication, while remote endpoints retain the cloud
  timeout. The frontend no longer ends a healthy silent local-model run after
  90 seconds.
- Provider capacity errors use a concise, actionable message in both streamed
  and non-streamed failure paths.

## [0.3.10] - 2026-08-24

### Added

- First-run setup now lets people choose an accent color and light or dark
  appearance before starting the product tour. Fresh profiles start in dark
  mode unless a preference has already been saved.
- Help & About now brings update checks, documentation, GitHub Discussions,
  issue reporting, social updates, and the project star link together in one
  place.
- The Recycle Bin can be cleared in one confirmed action.
- AI settings includes a Skills tab that previews the upcoming feature.

### Changed

- The empty library uses the current Oleafly icon and product description, with
  clear actions to create a new project or import an existing one. Redundant
  library header controls stay hidden until a project exists.
- Product tours have clearer copy and more reliable placement in small windows.
  Template browsing remains scrollable during onboarding, project and AI tours
  stay separate, and Command or Control plus Enter advances the current step.
- PDF preview guidance now covers the screen reader, search, zoom, dark mode,
  source sync, page controls, and export tools.
- The Diagram Composer tour focuses the canvas and compiled preview, removes a
  repeated interaction step, and uses a clearer file-import icon.

### Fixed

- Tour controls no longer clip outside the window in assistant-only layouts or
  smaller template and settings views.
- Required template steps can be skipped, and tour spotlights now cover the
  complete compile control and compiled diagram preview.
- Mascot blinking changes only the eyes, so the image no longer jumps or
  flickers. The mascot also blinks in Help & About.
- The About summary no longer overlaps the app icon in narrow settings windows.

## [0.3.9] - 2026-08-23

### Added

- The project library adds a header search and can switch between book covers
  and a compact list. It remembers the selected layout, exposes Grid or List
  as an explicit default in Project settings, and keeps hover previews
  available in both. List rows can also open the compiled PDF in a modal
  without leaving the library, show where a project was forked from, and keep
  favorite controls visible. Advanced filters cover engine, project kind,
  favorites, PDF availability, and creation or modification date.
- Data Storage settings report the actual size of the Oleafly data folder,
  including project, file, image, PDF, Git history, build cache, and app-data
  aggregates. Deleted projects now move to a Recycle Bin there, where they can
  be restored or explicitly deleted forever. Oleafly never clears it
  automatically. A separate danger zone can move every active project there at
  once. GitHub setup guidance is hidden after an account is connected.

### Changed

- The README downloads badge now refreshes every 30 minutes instead of every
  six hours.

### Fixed

- Source control now shows the repository's real current branch, including
  custom branch names, and new projects honor Git's configured default branch.
  When Git has no valid preference, new projects start on `main`.
- LaTeX outline titles render escaped characters such as `\&` as readable text
  and expand simple project-defined title macros instead of exposing raw LaTeX.
  Outline entries also use a slightly larger font.
- Advanced project filters close when focus moves elsewhere while remaining
  open during select-menu interactions.
- Oleafly Tools search now has an explicit accessible name and reliable
  cross-platform automation.
- WYSIWYG list formatting interactions are more reliable in Linux webviews.

## [0.3.8] - 2026-08-22

### Added

- The document outline is back above Structure. It follows `\input` and
  `\include`, tracks the active heading, and keeps the project-wide Structure
  map close by without mixing the two views together.
- Sticky scroll keeps the current LaTeX sections and environments at the top of
  the source editor. It can be turned off from the Editor appearance settings.
- Project info brings document and selection counts together with proofreading
  status. For documents split across files, the totals follow the same source
  graph as the outline.
- Appearance settings are grouped into App, Editor, PDF Preview, and Project
  tabs. The PDF tab includes default dark mode and PDF zoom shortcuts. The
  preview toolbar adds a text-first screen reader view that preserves tagged
  headings and reading order when the document provides them.
- Project settings can hide generated files and folders from the file tree
  using editable name and glob patterns.
- Project cards in the library have a visible actions menu, so details, export,
  color, fork, and delete actions no longer depend on right-clicking.

### Changed

- The line-number column uses less space while the sidebar is open.
- Proofreading shows every retained finding and refreshes large result sets
  without repeatedly rescanning the document.
- Project import separates local and cloud sources. GitHub entries identify
  private repositories and can be opened in the browser without importing.
- Compiler resources, language servers, fonts, and deadline data try Oleafly's
  verified download mirrors first, then fall back to their upstream sources.
- Compile logs follow new output only while the view is already at the bottom,
  and toolbar controls respond to the space available instead of moving into an
  overflow menu too early.
- Experimental tools that are turned off are also hidden from the omnibar.
- Screen reader pages use the preview's main scroll area, grow to fit their
  extracted text, and reset to the rendered PDF when the active project changes.

### Fixed

- Proofreading no longer freezes the app when a large set of findings changes.
- Structure no longer repeats headings or bibliography files when local and
  language-service results describe the same item.
- Compiler-choice and confirmation dialogs remain clickable during compilation.
  Quitting also stops waiting after five seconds if pending saves cannot finish.
- The Settings sidebar scrolls when the window is too short to show every
  section.

## [0.3.7] - 2026-08-19

### Added

- **Preflight now covers publication submission, not only resumes and
  accessibility.** Six independent checks inspect compile and layout quality,
  publication requirements, ATS extraction, accessibility, references and
  assets, and privacy for blind review. Publication rules use separate profiles
  for general submissions, arXiv, IEEE, ACM, journals, and theses. Findings are
  marked verified, advisory, or manual so a heuristic is never presented as a
  proven failure. The reader view now opens from the panel header in a page-by-
  page modal.
- **Project import accepts ZIP, folders, Markdown, Word, and linked GitHub
  repositories from one menu.** Markdown and Word files are converted with
  Pandoc's full Markdown syntax, including attributes and fenced divisions,
  before the new LaTeX project opens. Reference libraries can be imported from
  Zotero RDF, EndNote XML, RIS, or BibTeX in the References panel.
- **AI personas and searchable model selection.** Research Writer, Document
  Editor, and Critical Reviewer provide useful starting points. The active
  persona is visible in the composer and replaces the default instructions for
  that run. Long model lists can be searched without stretching the menu.
- **Version history has a Git timeline and editable labels.** Commit IDs can be
  copied, labeled versions have their own view, and removing a label leaves the
  underlying commit untouched.

### Changed

- **First-party OpenAI requests use the Responses API.** Tool calls replay the
  provider's reasoning and function-call items without server-side storage.
  OpenAI-compatible custom providers keep their declared wire format.
- **OpenAI model discovery uses a maintained compatibility catalog.** Oleafly
  intersects the provider's live model list with its shipped registry, which
  keeps audio, embedding, image-only, and other incompatible endpoints out of
  chat while still allowing a user to add a model ID explicitly.
- Project controls, import menus, chat history, Git history, scrollbars, and
  narrow AI composer layouts have been tightened for the desktop interface.
- **Saving a file with no changes is now a no-op.** A clean buffer is no
  longer rewritten to disk, which stops pointless library-thumbnail
  refreshes and empty automatic history commits that every compile-on-open
  used to cause. Successful compiles also record a fingerprint of what they
  were built from (engine, main document, source hashes) as groundwork for
  skipping unchanged recompiles in a later release.

### Fixed

- **Quitting can no longer lose your last edits.** Closing the window, Cmd+Q,
  and Restart now wait for every unsaved file to reach disk before the app
  exits, exactly like switching or closing a project. If a save fails, the app
  stays open, shows what went wrong, and leaves the choice between Stay and
  Quit anyway to you. The quit confirmation for a running TinyTeX install now
  comes after this save step, so confirming it can't throw away unsaved work.
  The separate PDF preview window still closes freely.
- **Creating a file with a taken name now says so — on every platform.**
  Creating a file or folder whose name is already in use gets the same
  conflict dialog as rename, with a suggested "name (2)" alternative. Names
  that differ only by capitalization count as taken too, because they compile
  on Linux and then break the project on macOS and Windows. Creating never
  replaces an existing file. Previously a duplicate name failed with no
  visible message at all.
- **Agent runs stay pinned to their project.** A run that outlives a project
  switch can no longer touch the newly opened project: every tool call is
  checked against the project the run started in and refused with a clear
  error instead of executing there. Read-only project tools (read file, list
  files, search) also run directly in the backend now, using the same native
  handlers as the MCP server, so they answer without a webview round trip and
  keep working while the window is busy.
- **Long OpenAI agent runs no longer stop at the old 100,000-character safety
  guard.** The aggregate budget now matches the documented per-tool limits and
  retains the provider items needed for later tool turns.

## [0.3.6] - 2026-08-09

### Security

- **Provider API keys no longer reach the editor process.** Every AI call now
  runs in the Rust backend, which reads the credential itself. The app window
  is told only that a key exists. Previously each configured key was handed to
  the same process that parses untrusted LaTeX, BibTeX, and PDF files, so a
  single injection there could have exposed every provider key at once.

### Added

- **MCP answers project tools without the app window.** Reading, writing,
  searching, listing, creating, renaming, and deleting project files are served
  directly by the backend, so an external MCP client is no longer blocked when
  the window is busy. Tools that genuinely need the interface, such as figure
  preview and PDF vision checks, still run in the app.
- **Overleaf-style compiler choice.** The compile options menu now offers
  pdfLaTeX, XeLaTeX, and LuaLaTeX alongside Tectonic and Auto. An explicit
  choice pins the compiler in `project.json` and overrides source detection,
  exactly like Overleaf's Compiler setting. Auto keeps the existing behavior:
  the magic comment or font packages decide, with pdfLaTeX as the default.
- **Editor preferences.** Settings gains three toggles: Auto-complete
  (suggestions while typing, with Ctrl+Space always available), Auto-close
  brackets, and Non-blinking cursor. All three apply instantly without
  reopening the editor.
- **Inline suggestion.** The rest of the most likely completion now appears in
  dim text after the cursor, accepted with Tab and dismissed with Escape. The
  candidate comes from the completion sources the editor already runs, so
  there is no model call, no network, and no delay. While the completion popup
  is open the preview mirrors the highlighted option and Tab stays with the
  popup, so the two surfaces can never disagree. Turn it off under Settings,
  Inline suggestion.

## [0.3.5] - 2026-08-06

### Added

- **Import from Overleaf.** The Library and the template chooser now import an
  Overleaf ZIP export or a plain folder as a new project. The main document is
  inferred automatically: a `% !TeX root` magic comment wins, otherwise
  `\documentclass` and `\begin{document}` scoring picks the entry, and a lone
  `.tex` file is used as is. Extraction is hardened with path, size, and depth
  limits, junk files are filtered, and a single wrapping folder is unwrapped.
  Full issue: https://github.com/Oleafly/Oleafly/issues/42
- **latexmk engine for full Overleaf parity.** Projects can compile through a
  system TeX distribution (MacTeX, TeX Live, MiKTeX, or TinyTeX) driven by
  `latexmk`, which orchestrates Biber, makeindex/makeglossaries, pythontex,
  shell-escape, and multi-pass builds the way Overleaf does. The TeX flavor is
  chosen from the source (`% !TeX program` comment, fontspec detection,
  pdfLaTeX default) and shell-escape is enabled only when the document needs
  it. Imported LaTeX projects pick latexmk automatically when a system TeX is
  detected; everything else stays on the bundled Tectonic engine.
- **Engine choice that explains itself.** Opening a project scans the whole
  tree for Tectonic gaps (minted, glossaries, pythontex, shell-escape,
  biblatex, pdfTeX-only classes) and a failed compile that matches a known gap
  opens a three-option engine picker: use system TeX, download TinyTeX, or
  keep Tectonic. Errors that originate in a publisher class or style file are
  recognized as engine gaps too. The per-project choice lives in the compile
  options menu, and Settings gains a default engine for new projects plus a
  panel listing detected TeX distributions.
- **Seamless TinyTeX install.** The on-demand TinyTeX download is pinned to a
  fixed upstream release (v2026.08) so every install of a given Oleafly build
  gets the same TeX Live snapshot. The installer checks free disk space first,
  shows phased progress for download, unpack, and packages, resumes
  interrupted downloads across app launches, pauses a running compile and
  re-queues it, and intercepts window close and Cmd+Q with a clear
  confirmation while an install is running.
- **Missing packages install themselves.** When a latexmk compile fails on a
  missing `.sty` or `.cls`, Oleafly names the packages and offers a one-click
  install through tlmgr, then recompiles automatically.
- **Reproducible projects.** `project.json` now carries the compile engine and
  a TeX pin (distribution plus tlmgr package versions) so collaborators open
  the same setup. Coauthors are prompted to install missing pinned packages
  with one click, a differing distribution gets a one-time heads-up, and every
  successful compile writes a provenance record under `.oleafly/builds/`.

### Fixed

- **biblatex / Biber for Overleaf and journal imports.** LaTeX compiles now put a
  pinned Biber 2.17 (`tectonic-biber`, matched to Tectonic 0.16’s biblatex 3.17)
  on the compile child’s `PATH`, recover with an explicit Biber + re-typeset when
  a `.bcf` is left without a usable `.bbl`, and surface clear mode A (missing)
  vs mode B (version skew) notes in the log. Opening a project also scans for
  Overleaf-style requirements (biblatex, minted, glossaries, shell-escape, fonts).
  Full issue: https://github.com/Oleafly/Oleafly/issues/40
- **PDF export no longer fails on macOS permission quirks.** After a
  successful save, a failure to fsync the destination's parent folder (common
  on macOS for folders like Desktop or Downloads) is treated as non-fatal
  instead of flipping the export result to an error, and export failures now
  surface a clearer diagnostic in the preview pane.

## [0.3.4] - 2026-08-04

### Fixed

- Home project right-click menu showed dark text on a dark background in light
  mode, making the menu hard to read. The menu and the “Change book color”
  submenu now use themed popover colors.
  Full issue: https://github.com/Oleafly/Oleafly/issues/37

## [0.3.3] - 2026-08-02

### Changed

- The LaTeX completion catalogs are now generated from the packages
  themselves. `scripts/latex-corpus-build.mjs` reads each package's own source
  from a TeX Live installation, so every entry traces back to the package that
  declares it, and regenerating against a newer TeX Live picks up new packages
  with no manual curation. Coverage grows from 247 catalogs and 26,264
  commands to **6,274 catalogs and 424,053 commands**, including 686 document
  classes.
- Deprecated-but-working commands are no longer marked as discouraged. A
  package declares them exactly like any other command, so nothing in the
  source distinguishes them.
- Pushing a release tag now builds a complete, verified draft and stops there.
  Publishing updates the auto-update feed that installed clients follow, so it
  is a separate, deliberate step rather than an automatic consequence of
  tagging.

### Added

- A contributor licence agreement (`CONTRIBUTING_CLA.md`). Contributors keep
  their copyright and grant the maintainer the right to relicense.

### Fixed

- The end-to-end suite can no longer report success while silently skipping
  work. A spec file that never runs now fails the suite, every run ends with a
  manifest of what executed, and individually skipped tests are listed by name.
  Two flaky large-document specs were also fixed: they hung whenever the app
  window lost focus, and asserted editor geometry before it had settled.


## [0.3.2] - 2026-08-01

### Fixed

- Restored the visible, interactive Source editor in packaged desktop builds.
  Startup splash styles are now external so Tauri's CSP rewriting does not
  block CodeMirror's runtime stylesheet; the editor also measures during its
  first layout and fold/search icons have bounded geometry.

## [0.3.1] - 2026-08-01

### Added

- A themed splash screen while the app starts. It resolves the stored theme
  before the first paint, so light-theme users no longer see a dark flash, and
  it names the stage it is on rather than showing an empty window.
- Document citation scan: a "From document" mode in Citation Search splits the
  manuscript into paragraphs, searches arXiv, Semantic Scholar, Crossref,
  PubMed, and OpenAlex (Google Scholar via an optional Serper key), hides
  papers already in the bibliography, scores candidates 0–100 with FOR/AGAINST
  reasoning from your configured AI provider (citation-count heuristics when
  no provider is set), and adds picks straight to the library or `.bib`.
- Friendly / Fire paper review: a Review tab that streams a structured
  manuscript review in a supportive-mentor or hardened Reviewer #2 voice.
- Package-aware LaTeX intelligence: completions for 2,800+ package and 600+
  class names with CTAN descriptions, per-package commands, environments,
  options, and key=value arguments for the packages a project actually uses,
  plus `@` math shortcuts, glossary intelligence, and structured compile-log
  parsing with nested-file error attribution.
- `% !TEX root` magic comments now set the effective main document across
  compile, SyncTeX, export, and project intelligence, with a toolbar
  indicator and a warning when the target is missing.
- Editor UX density: equation previews when hovering references whose label
  sits in math, `\includegraphics` thumbnails on hover, reference numbers
  from the last compile in hovers and completions, Enter continues `\item`
  lists, shortcuts to close or surround with environments, and a
  mask-accurate word count that skips math and code.
- New "Experimentation" settings section (under Advanced) for beta features,
  with a callout noting they are experimental and not fully tested.

### Changed

- The Visual/Code editor toggle is now gated behind a "Visual editor"
  experimental setting (off by default). When off, documents open in the code
  editor only; diagrams keep their own canvas toggle.
- The Oleafly Tools gallery, the individual LaTeX tools (PDF import,
  equations, tables, BibTeX, lab and literature search, deadlines), and their
  slash commands are gated behind a "LaTeX tools" experimental setting
  (off by default).
- Reordered the top omnibar commands to Create, Open Diagram Composer, theme,
  then settings.
- Windows now runs in a frameless window. The native OS menu bar and title bar
  are removed, and custom minimize / maximize-restore / close controls — with a
  divider separating them from app controls — are rendered in the toolbar and in
  every fullscreen tool surface (library, editor, PDF/equation/biblatex/table/
  search/deadlines tools, and the diagram composer). macOS and Linux keep their
  native menu bar and title bar unchanged.

## [0.3.0] - 2026-07-30

### Added

- Added project-aware editor intelligence for LaTeX, Markdown, Typst, and
  BibTeX, with engine-specific syntax highlighting, recoverable parsing,
  diagnostics, completion, navigation, and symbol information.
- Added full LaTeX source support for `.tex`, `.ltx`, `.latex`, `.sty`, and
  `.cls` files, including command and environment completion, argument
  snippets, delimiter and environment checks, package and document-class
  suggestions, and project-defined macros.
- Added project-defined LaTeX command support for classic `\newcommand` and
  `\newenvironment` forms, modern xparse declarations, optional arguments,
  delimited arguments, and completion snippets that preserve each definition's
  argument shape.
- Added live project-wide reference checking for LaTeX, Markdown, and Typst,
  including duplicate and unresolved targets, includes and imports, links,
  assets, Markdown anchors, and broad LaTeX forms such as `\eqref`,
  `\pageref`, `\autoref`, `\cref`, `\nameref`, and range references.
- Added definition and reference navigation across files from Source and
  Visual mode, with keyboard navigation, context-menu actions, hover details,
  exact source ranges, and project-revision-aware results.
- Added citation checking and completion for LaTeX, Pandoc Markdown, Typst,
  and BibTeX, including multi-key citations, duplicate-key diagnostics,
  recoverable malformed-entry parsing, bibliography metadata, and a Visual
  citation picker.
- Added Local and Project structure views for document headings, sections,
  labels, commands, environments, includes, bibliography entries, and other
  engine-specific symbols, with filtering and direct navigation to source.
- Added live inline and display math previews in LaTeX and Markdown Source and
  Visual mode, rendered with KaTeX while keeping the original expression
  directly editable.
- Added an integrated PDF workspace for LaTeX, Markdown, and Typst with page
  navigation, zoom and fit modes, continuous scrolling, text selection,
  document search, an outline, links, download and save actions, and a
  detachable preview window.
- Added forward and inverse SyncTeX navigation between source and the
  integrated PDF, including cross-file jumps for included documents.
- Added useful SyncTeX navigation while the visible PDF is stale. Oleafly maps
  unchanged lines exactly and modified regions to the nearest unchanged source
  anchor, while retaining revision and displayed-output guards.
- Added live English grammar checking with Harper in Source and Visual mode
  for LaTeX and Markdown and in Source mode for Typst, with American, British,
  Australian, Canadian, and Indian English dialects.
- Added offline Hunspell spellchecking with suggestions for American English,
  British English, Australian English, German, and French.
- Added global and per-project dictionaries with add, remove, ignore,
  un-ignore, searchable project groups, locale selection, availability
  reporting, and immediate diagnostic refresh after dictionary changes.
- Added source-aware prose extraction for LaTeX, Markdown, and Typst so
  grammar and spelling ignore commands, code, comments, URLs, citations, math,
  and other non-prose syntax without shifting diagnostic positions.
- Added native language-service integration for TexLab 5.26.0 and Tinymist
  0.15.2, including semantic tokens, diagnostics, completion, hover,
  definitions, references, document symbols, and workspace symbols where the
  server supports them.
- Added a consent-based TexLab setup flow and a verified, bundled Tinymist
  resource for supported macOS, Windows, and Linux release targets.
- Added visible analysis states for starting, ready, partial, unavailable,
  unsupported, failed, stale, and not-yet-run capabilities, with actionable
  retry or setup actions where appropriate.
- Added an executable editor-support contract, multi-engine fixture project,
  language-server smoke tools, release checks, and performance budgets for the
  editor, proofreaders, project index, PDF viewer, and native services.
- Added book-scale regression and performance coverage built around a
  compilable 6,200-line manuscript with mostly unique prose, ten families of
  mathematics, chapters, cross-references, citations, theorems, tables, lists,
  footnotes, and proofreading findings. Native tests keep the Source Tree,
  editor, and rendered PDF open while exercising distant scrolling, slow
  typing, multiline paste, undo, redo, completion, recompilation, and SyncTeX.
- Added Citation Search, a desktop research tool that queries arXiv, Semantic
  Scholar, Crossref, PubMed, and OpenAlex in parallel, combines duplicate
  records, exports BibTeX, and saves citations.
- Added source information, availability states, publication year and open
  access filters, recent research topics, and a clear USPTO migration state
  to Citation Search.
- Added Citation Search under the Integrations section in Settings, with an
  optional Semantic Scholar API key and locally bundled brand icons.
- Added command palette and search omnibar aliases for every Oleafly tool,
  including `/citations-search`, `/pdf-to-latex`, `/lab-search`, and
  `/conference-deadlines`.
- Added country flags, country filtering, and live OpenAlex institution
  records to Lab Search.

### Changed

- Rebuilt editor analysis around revisioned project snapshots and dedicated
  workers. File edits, creates, renames, moves, and deletes now invalidate only
  affected results, while stale asynchronous responses are rejected before
  they can update the editor or sidebar.
- Unified lexical analysis, project intelligence, and native language-server
  results into one diagnostics and completion pipeline. Local analysis remains
  useful while an optional native service is starting or unavailable.
- Moved grammar checking, spellchecking, and project indexing off the main
  thread, with cancellation, request generations, bounded result sizes, and
  full-source processing rather than silent character or issue cutoffs.
- Made syntax highlighting immediate while expensive semantic-token,
  proofreading, and inline-preview refreshes wait for active scrolling or
  typing to settle.
- Reworked editor diagnostics as a single stable presentation layer shared by
  syntax, compilation, language-service, reference, citation, spelling, and
  grammar findings. Diagnostic gutters and cards no longer alter source-line
  geometry.
- Kept Source and Visual editors mounted at valid panel dimensions when
  switching modes, preserving history, selection, focus, measured line
  heights, and scroll position without rebuilding the editor.
- Preserved unsupported or custom LaTeX constructs in Visual mode as
  source-owned inline and block content, with clearer editing affordances and
  lossless round-tripping back to Source mode.
- Reworked compilation startup into a single staged preview state covering
  language service, language analysis, compilation, and PDF rendering. The
  latest successful PDF remains visible while a newer revision is pending or
  fails.
- Made PDF freshness content-aware. If an edit is removed with Undo or
  Backspace and the complete source set again matches the compiled inputs,
  Oleafly immediately restores the preview to current without recompiling.
- Refined the stale-preview badge to use a neutral surface in light and dark
  themes with a compact status dot, clearer contrast, and no translucent
  document icon.
- Moved language-service, compiler, and proofreading notices to the standard
  Sonner notification system and removed competing custom notification
  surfaces.
- Improved PDF controls for compact windows and single-page documents,
  including responsive overflow handling and hiding controls that have no
  effect when only one page exists.
- Made the project intelligence, references, structure, and dictionary
  interfaces responsive, keyboard accessible, and explicit about loading,
  current-revision, empty, partial, and unavailable states.
- Replaced zero-value reference hover cards with no popover, so symbols without
  references no longer open an empty “0 references” panel.
- Standardized editor popovers, badges, and suggestion surfaces on primary and
  neutral theme colors, including a consistent dark surface for reference
  details.
- Split and lazy-loaded heavy editor, PDF, language-service, proofreading, and
  dictionary code paths, and tightened the production JavaScript bundle
  budget without delaying the initial workspace render.
- Isolated auto-compile observation from the main application layout so a
  book-sized keystroke reschedules compilation without rerendering the toolbar,
  panel tree, editor shell, and PDF preview. Word count is likewise computed
  only when its popover is opened.
- Updated release packaging and CI to validate the language-server manifest,
  dictionary pairs, third-party notices, frontend bundle budget, and
  target-specific Tinymist resource before distribution.
- Redesigned Oleafly Tools as a larger responsive gallery with colored icons,
  command badges, neutral card borders, and full-width Convert, Validate,
  Tables, and Research sections with headings aligned above each card group.
- Rebuilt Lab Search with a larger search interface, structured institution
  cards, a consistent blue institution icon, colored metrics, and direct
  links to institution websites, ROR, and OpenAlex.
- Redesigned Conference Deadlines with a focused page header, summary
  metrics, improved filters, readable countdown panels, and responsive cards
  without colored top borders.
- Increased the visual scale and information hierarchy of Citation Search,
  including checked source badges, a scrollable database information panel,
  and responsive desktop and mobile layouts.
- Revised public interface copy throughout the app for a concise,
  institutional tone and simpler punctuation.
- Deepened the editor selection colour in every theme. Selection now mixes the
  accent into the editor surface instead of washing it over with alpha, which
  desaturated toward grey on dark backgrounds.
- Ask AI selection presets (Paraphrase, Improve Writing, Fix Grammar & Style,
  Expand & Elaborate, Find References) now run as inline edits with a
  strikethrough/insert diff to accept or reject, instead of opening a chat and
  switching away from the editor.
- Restyled the inline AI accept/reject/retry controls as a compact icon group
  behind the animated AI outline, with the keyboard shortcuts still active but
  no longer printed on the buttons.

### Fixed

- Fixed projects intermittently opening to a blank workspace while native
  language services initialized, retried, or replaced a previous project
  session.
- Fixed repeated project opens and mode switches leaking native
  language-service sessions until the session limit was reached. Sessions now
  close, serialize, and reconnect against the active project lifecycle.
- Fixed the “Language service unavailable” state persisting during normal
  startup and improved retry behavior after a missing, declined, interrupted,
  or failed native service setup.
- Fixed a project opening without automatically compiling its current main
  document and aligned first-open compilation with the active document engine
  and project revision.
- Fixed redundant compiler, language-service, and proofreading notifications
  appearing above the central compilation state.
- Fixed the manual “Compile now” action flashing for a frame during automatic
  compilation and other transient preview-state changes.
- Fixed compilation progress replacing the PDF workspace with an oversized
  card, excessive accent color, or inconsistent icons. Progress now uses the
  application primary color and completed steps use a clear success state.
- Fixed Source and Visual project reopens scrolling the browser document
  instead of the editor, pulling the workspace under the title bar, hiding the
  top toolbar, or leaving the application shell displaced.
- Fixed Visual mode reopening to a blank screen after returning to the home
  view, including focus and selection restoration that previously scrolled
  document-level containers.
- Fixed editor-to-PDF and PDF-to-editor navigation scrolling the entire
  project layout when selecting a table, reference, diagnostic, or SyncTeX
  target.
- Fixed the application toolbar being covered by resizable editor and preview
  panels and hardened panel sizing against zero-height, oversized, and
  off-screen workspace states.
- Fixed fast editor scrolling exposing large blank gaps, detached line
  numbers, temporary font-size changes, duplicated scrollbars, or source lines
  that appeared only after scrolling stopped.
- Fixed Source-mode Undo and Redo redundantly invalidating the document
  version and rebuilding language, completion, proofreading, and editor-tool
  compartments after CodeMirror had already applied the history transaction.
  Large-book history operations now preserve line geometry and remain inside
  the editor action latency budget.
- Fixed proofing, semantic tokens, diagnostics, and inline previews rebuilding
  decorations during kinetic scrolling and destabilizing CodeMirror's
  virtualized height map.
- Fixed display-math previews becoming block widgets that changed line
  geometry, shifted the cursor line upward while typing, disappeared during
  edits, or restored the editor to a different scroll position.
- Fixed live math previews rendering a wider loading placeholder before KaTeX
  output, rescanning entire large documents, or retaining stale widget state
  after a virtualized remount.
- Fixed diagnostic hover cards overlapping source text, painting duplicate
  tooltips, escaping panel bounds, or contributing height to the document.
- Fixed LaTeX backslash completion disappearing after the language-service and
  project-completion layers were enabled.
- Fixed broad reference and citation forms being omitted from live fallback
  completion and diagnostics while the project index or native service was
  still starting.
- Fixed proofreading for Typst being reported as unsupported and added
  offset-preserving Typst prose masking for grammar and spelling.
- Fixed dictionary changes, dialect changes, and ignored-word edits leaving
  stale proofreading decorations in Source or Visual mode.
- Fixed Visual-mode raw LaTeX leaking into prose styling, receiving unrelated
  rounded backgrounds, or losing preserved constructs during round trips.
- Fixed stale compile and PDF-load responses replacing a newer accepted PDF,
  and fixed detached preview windows accepting output from the wrong
  generation or main document.
- Fixed a stale badge remaining after the document was restored byte-for-byte
  to the exact source set that produced the displayed PDF.
- Fixed SyncTeX being disabled for every stale preview, even when a safe exact
  or nearest-unchanged mapping was available.
- Fixed cross-file SyncTeX jumps resolving the wrong file when projects
  contained similarly named paths, and added displayed-checkpoint guards so
  an older PDF cannot use a newer compile's mapping.
- Fixed PDF search, outline, selection, page count, and loading state races
  when switching projects, recompiling rapidly, or opening a detached preview.
- Fixed the page-layout toggle appearing in the PDF toolbar when the document
  contains only one page.
- Fixed malformed LaTeX, Markdown, Typst, and BibTeX files collapsing into
  empty “no issues” results instead of retaining partial structure and useful
  diagnostics around the damaged source.
- Fixed compiler and language-service failures presenting as a successful
  empty preview or analysis state.
- Fixed several jsdom geometry assumptions, dictionary end-to-end selectors,
  stale test mocks, lint regressions, and bundle-budget expectations uncovered
  by the expanded editor test suite.
- Fixed command palette searches beginning with `/` so registered tool
  aliases resolve directly.
- Replaced publication year number steppers with validated year selectors,
  including safe fallbacks and prevention of invalid ranges.
- Fixed tool navigation while a project is open by preserving the requested
  destination until the project closes.
- Fixed bundled deadline timestamps that displayed as raw seed metadata
  instead of readable dates.
- Fixed crowded tool headers on narrow screens by hiding redundant
  subtitles when space is limited.
- Fixed the template-gallery tour step drawing its pointer arrow into empty
  space when the window is wide enough that the tooltip sits beside the
  dialog instead of above it.
- Fixed the tour footer overflowing its tooltip on long tours (Diagram,
  Settings). Every tour keeps one dot per step and slides a fixed seven-slot
  window over them, so the row's width never changes as the step advances.
- The Diagram tour's "Compiled preview" step now compiles the starter
  drawing so the preview pane shows a real render instead of an empty
  placeholder.
- Fixed Enter confirming a destructive dialog regardless of which button had
  focus. Initial focus is Cancel, so pressing Enter to back out of deleting a
  project performed the deletion. The shortcut is now limited to
  non-destructive confirmations.
- Fixed a completed compile being discarded when the source was edited while it
  ran. Editing during a compile marks the result stale, which the preview
  already labels, rather than throwing away a finished PDF with nothing
  requeued.
- Fixed "Stop compilation" being unreachable: the compile options menu was
  disabled while compiling, which is the only state in which that item applies.
- Fixed the whole application being scrollable behind `body { overflow:
  hidden }`. The editor theme sized CodeMirror's body-level tooltip host to a
  full viewport, doubling the document height, which let tour steps and focus
  reveals shift the entire window and snap it back.
- Fixed tour steps scrolling the app for targets that were already on screen.
- Fixed the line under the cursor showing a different selection colour from the
  rest of a multi-line selection; the active-line highlight now yields while
  text is selected.
- Fixed the PDF preview replacing a rendered page with the multi-stage startup
  panel on every recompile, and showing that panel before a rotation. Rotation
  now reports progress on its own control.

### Security

- Pinned every supported TexLab and Tinymist archive, executable, target,
  runtime argument, initialization option, byte length, and SHA-256 digest in
  one fail-closed manifest shared by development, CI, packaging, and runtime.
- Hardened language-server downloads and extraction against unsafe redirects,
  unapproved hosts, path traversal, absolute paths, links, reparse points,
  duplicate archive entries, unexpected members, tampered files, and
  time-of-check/time-of-use path replacement.
- Installed verified native services atomically into versioned app-local-data
  paths, with containment and file-type checks repeated before launch and
  repair of corrupt regular-file installs.
- Disabled native language-server build and PDF export side effects during
  document analysis, bounded concurrent sessions and message sizes, and tied
  process ownership to the active project lifecycle.
- Kept TexLab out of application bundles pending explicit redistribution
  approval; setup requires informed user consent and identifies the pinned
  version, license, source, purpose, and local destination.
- Bundled Tinymist only as its immutable, checksum-pinned upstream archive and
  included the corresponding Apache 2.0 license and attribution in each
  supported release.
- Kept grammar and spelling local and offline. Harper, Hunspell, dictionaries,
  ignored words, and document prose run in application workers without sending
  manuscript text to a remote proofreading service.
- Added CSP-compatible WebAssembly loading for local proofreaders and hardened
  PDF link and action handling so unsupported or unsafe targets cannot execute
  through the integrated viewer.
- Refused language-server configuration from the webview that selects an
  executable, its arguments or its environment. The JSON-RPC bridge forwards
  arbitrary methods, and `workspace/didChangeConfiguration` could otherwise
  point a language server at any binary and have it spawned.

## [0.2.8] - 2026-07-26

### Added

- Added live API key validation: pasting a key checks it against the provider
  and fetches its current model list before saving.
- Added per-provider model management: toggle models on or off, add models by
  id, delete with confirmation, and restore a provider's built-in models.
- Added custom providers: connect any OpenAI-compatible endpoint by base URL,
  including local servers such as Ollama and LM Studio, with inline field
  validation.
- Added Google Gemini and Perplexity as built-in providers, and the official
  Z.AI logo.
- Added provider logos throughout: beside each model in the model dropdown,
  in the closed selector, and on provider cards.
- Added personas: named, colored instruction presets managed in Settings and
  switched from the chat's Prompts menu, with a create shortcut that deep
  links into Settings.
- Added a default chat model setting; the chat panel switches models
  per conversation without changing the default.
- Added a guided tour for the new AI settings and refreshed the AI chat tour,
  with a redesigned tooltip: step progress dots, an animated spotlight that
  glides between targets, and confetti when a tour completes.
- Added keyboard navigation to all tours: Cmd or Ctrl with the arrow keys
  moves between steps, Escape or Skip asks before quitting, and the
  shortcuts are shown on the buttons.
- Added an accent color picker to the welcome screen.
- Redesigned Generate a template with AI: example prompts, a model picker
  for the run, staged progress with a live compiled preview, editable
  details, Regenerate, save or unsave to the library, and Use this template
  jumping straight into project creation.
- Added an AI Generated category and card badge in the template gallery,
  generation from the empty search state, and a manager in Settings,
  Downloads to view and delete saved AI templates.
- Added Enter to confirm and Escape to cancel in confirmation dialogs, with
  the shortcuts shown on the buttons; Cmd+Enter creates a project from the
  wizard and submits the AI dialogs.

### Changed

- Reorganized AI settings into Providers and keys, Instructions, and Personas
  tabs; the tools catalog and PDF capture toggle now live under Instructions.
- Reorganized more settings into tabs: Downloads (Fonts and Templates),
  Data Storage (Local store and Cloud sync), Dictionary, Keyboard
  Shortcuts, and the MCP connect snippets per client, now including a
  Codex CLI config.
- Notifications moved to the bottom right and are rendered by sonner with
  close buttons.
- Connected providers all show a green Connected badge; the redundant
  Activate button is gone and the default model lives under Instructions.
- The Diagram Composer hint floats as a centered island with the canvas
  controls in a pill cluster, and standalone text labels adapt to the
  canvas theme.
- Advanced settings sections are visible by default.
- Chat drafts survive layout switches, and a streaming reply keeps running
  when the panel closes, reattaching when you come back to that chat.
- Reasoning and tool call sections in chat start collapsed.
- The app launches maximized.
- macOS releases are code-signed and notarized.

### Fixed

- Fixed dialogs and dropdowns opening behind the Settings window.
- Fixed the voice button overflowing the chat toolbar on narrow panels.
- Fixed generated LaTeX templates referencing colors without loading xcolor,
  and surfaced a clear warning when a generated draft fails to compile.
- Fixed saved AI templates missing their preview in the gallery and the
  project wizard.

## [0.2.7] - 2026-07-24

### Added

- Added a Zotero integration tab (API key + user ID) alongside GitHub and
  alphaXiv, under a new Settings → Integrations section that replaces the
  old GitHub-only settings page.
- Added a hover "more actions" menu on file tree rows, reusing the same
  actions as the existing right-click context menu.
- Added fork provenance: a fork/commit icon on project cards and a "Forked
  from" field in Project details for projects created via duplicate.
- Added an auto-fit-to-height preview the first time a project's PDF loads.
- Added a "None" background pattern option, keeping Dots as the default.
- Added a rendered table preview to the LaTeX Table Generator alongside the
  raw code.
- Added export history entries for DOCX/HTML/Markdown/text/PPTX/EPUB
  exports, matching what PDF exports already recorded.
- Added a "Learn" link (oleafly.com/learn) alongside Documentation in the
  Help menu and Settings → Help & About.

### Changed

- Restructured Settings' GitHub page into an Integrations section with
  separate GitHub/alphaXiv/Zotero tabs, and moved the per-project repository
  controls (now redundant with the Git panel and Publish dialog) out of
  global Settings.
- Made the local Git panel usable without a GitHub connection: status,
  diffs, staging, commits, and discard/restore all work purely locally now;
  only Push/Pull require a connected remote.
- Replaced the diagram project's permanent code/canvas split view with a
  single Code/Canvas toggle in the editor toolbar, matching the existing
  Code/Visual pattern for other project kinds.
- Widened the default diagram connector stroke and the project grid/filters
  layout on large screens.
- Updated the app's tagline to "A local-first workspace for research
  papers, technical documents, and resumes" throughout the UI and package
  metadata, reflecting the research tooling added this cycle (alphaXiv,
  Zotero, conference deadlines, academic lab search).
- Renamed Settings' "Offline & Downloads" section to "Downloads" and moved
  "Enable tour guides" to the bottom of General settings; reordered
  Appearance settings so Accent color follows Background pattern.
- Renamed "Copy version & system info" to "Copy Info" in Settings → Help &
  About.

### Fixed

- Fixed diagram projects losing their LaTeX document wrapper on every
  canvas edit, which was the actual cause of recurring "missing preamble"
  compile failures.
- Fixed diagram connector arrows rendering hidden behind grey group
  containers, and loaded `lmodern` in compiled diagrams so fonts better
  match the canvas preview.
- Used a clean curved connector for the positional-encoding node in the
  default diagram template instead of a short zigzagging orthogonal route.
- Fixed document exports (DOCX/HTML/etc.) failing silently against a stale
  system Pandoc install instead of auto-downloading a supported version.
- Fixed a crash where Harper's WebAssembly spellchecker couldn't initialize
  under the app's content security policy (#17).
- Fixed resize-panel layout errors crashing the whole app instead of
  falling back locally (#16).
- Fixed the ATS check missing common heading variants for Projects,
  Education, and Skills sections.
- Fixed the template gallery tour tooltip blocking template clicks, and
  replaced native title tooltips on tour buttons with the app's own
  Tooltip component.
- Fixed a race where the PDF preview's one-time auto-fit-to-height could
  fire after the user had already zoomed, silently overwriting their zoom
  level.
- Fixed the PDF preview being unable to scroll fully left at high zoom
  (single- and two-page layouts): centered flex/grid content only granted
  scroll room on one side once it overflowed its container.
- Fixed the sidebar Help menu's "Documentation" link pointing at Overleaf's
  docs instead of Oleafly's.
- Fixed Pandoc auto-download failing on every platform ("invalid pandoc
  executable member"): the extracted-binary size guard was capped at 100MB,
  smaller than the real pandoc binary everywhere (macOS ~180MB, Linux
  ~155-165MB, Windows ~220MB).

## [0.2.6] - 2026-07-24

### Added

- Renamed the LaTeX Tools gallery to Oleafly Tools and moved the Conference
  Deadlines board into it as a full page instead of a separate dock modal,
  with matching search-omnibar commands ("Open Oleafly Tools", "Open
  Conference Deadlines") and slash-command typeahead suggestions.
- Added example BibTeX snippets (a valid entry, a missing required field,
  duplicate citation keys) to the BibTeX Validator to show what it checks.
- Renamed the app from OpenLeaf to Oleafly across the UI, packages, Rust
  crate, environment variables, and data directory.
- Added a PDF-to-LaTeX import pipeline: upload a PDF or DOCX (via a bundled
  Pandoc conversion) and convert it into an editable LaTeX project, with
  two-column detection, heading classification, math symbol mapping, header
  and footer stripping, figure and image extraction, and an optional AI
  refine pass.
- Added template packs: an installable catalog of community/curated project
  templates, a custom-template save flow, and an AI template generator, all
  reachable from the new project gallery.
- Added a Conference Deadlines board (backed by the community ccf-deadlines
  dataset) with countdowns, filters, and curated extra venues.
- Added a LaTeX Tools gallery: a BibTeX validator, a visual table generator,
  an equation preview, an academic lab search, and the PDF-to-LaTeX
  converter, unified under one searchable picker.
- Reworked the Diagram Composer into a standalone scratch-project page with
  multi-destination save/download, AI-assisted template generation, and TikZ
  file import.
- Redesigned the home screen around a dock/modal navigation model: a
  floating HomeDock, collapsible sidebar, dashboard glass background, and
  full-page views for each tool.
- Added research connector tools available to the AI assistant: alphaXiv,
  OpenAlex literature search, citation verification, and project library
  search, with encrypted per-connector API key storage.
- Added a foundational WYSIWYG editor for LaTeX and Markdown projects: a
  Code/Visual toggle backed by a lossless LaTeX AST parser and serializer,
  a symbol picker, unified undo/redo between Code and Visual modes,
  continuous autosave, and a locked/dashed fallback rendering for LaTeX
  constructs the rich editor doesn't yet understand.
- Added an editor syntax theme picker (Linear, GitHub Dark, Dracula, Nord,
  Tokyo Night, Rose Pine, Catppuccin, One Dark) independent of the app's
  light/dark mode.
- Added an "AI Only" layout preset that hides the editor and PDF preview
  entirely.

### Changed

- Applied the app's editor syntax theme to the BibTeX Validator, LaTeX Table
  Generator, PDF-to-LaTeX source viewer, and Equation Preview, including real
  CodeMirror syntax highlighting (not just background/foreground colors) for
  the Equation Preview and BibTeX Validator input panels.
- Reordered the home dock so New Project is the first action, gave tool
  gallery cards a primary-color hover outline, and gave the BibTeX
  Validator, LaTeX Table Generator, and Lab Search pages the same icon-and-
  subtitle header as Equation Preview.
- Project lists in the search omnibar and Library now show a bookmark
  indicator, sort by most recently updated, and label dates as "Updated"
  instead of a bare date.
- Polished the Deadlines page: consistent border radius on filters, a blue
  hover state on the Website link, and a wider, centered search bar.
- Made the Equation Preview's Inline mode visually distinct from Display
  mode by rendering it within example sentence text, and removed a stale
  "render" status bar since equations already render live.
- Tectonic now continues past compile errors and reports all of them
  instead of stopping at the first, matching how Overleaf surfaces errors.
- Compile errors now show as red gutter markers at the actual source line,
  plus collapsible per-error cards in the Logs panel with a "go to code
  location" button, instead of one long raw log dump.
- Redesigned the editor toolbar: an overflow menu for narrow windows,
  reordered controls, a SyncTeX button, and the project's cover color shown
  as a dot next to the title.
- Redesigned home project cards: bigger covers, hover-reveal bookmarks with
  a count and filter, and the project kind/date moved below the cover.
- Redesigned the crash screen as a two-column layout with a stack trace
  panel.
- Redesigned the History modal, added a resizable sidebar, a floating
  find/replace panel, a selection-based AI action menu, and more citation
  import formats.

### Fixed

- Fixed the project bookmark button's background pill staying permanently
  visible on bookmarked projects instead of only showing on cover hover.
- Fixed compile-error line numbers not being extracted from Tectonic's V2
  CLI output, which broke the editor's gutter markers and "go to code
  location" button.
- Fixed the AI prompt textarea not auto-growing when its value is set
  programmatically (prefilled prompts, compile-fix handoff).
- Fixed a regression where lazy-loaded modals could briefly swallow clicks
  on the first project open of a session.
- Fixed the home screen's dot-grid background occasionally rendering as a
  solid bar at the top.

### Security

- Bounded several regular expressions used in citation, preflight, and
  LaTeX parsing to close denial-of-service (ReDoS) patterns flagged by
  CodeQL.
- Hardened HTML tag stripping in the Zotero RDF and EndNote XML citation
  importers, and fixed incomplete backslash escaping in the LaTeX table
  generator.
- Added explicit least-privilege `permissions` to CI workflows.

## [0.2.5] - 2026-07-20

### Added

- Added progressive, persisted onboarding for Home and project creation, the
  project workspace, Settings, AI Assistant, and Diagram Composer, with
  per-tour controls, accessible focus management, real required interactions,
  and manual restarts.
- Added customizable application shortcuts in Settings, a searchable shortcut
  reference, and conflict and reserved-key protection while preserving native
  editor and macOS clipboard commands.
- Added project metadata search and advanced filters for engine, kind, dates,
  cover color, bookmarks, preview availability, paths, IDs, and export history,
  plus project details and export-history dialogs.
- Added automatic local-port selection and restart handling for the MCP server,
  with clearer bearer-token controls and durable authenticated client
  configuration.
- Added self-contained E2E sidecar preparation that detects the Rust host, validates pinned Typst and Tectonic versions, and installs missing binaries before the app starts.
- Introduced a Rust `DocumentEngine` abstraction that gives LaTeX, Typst, and Markdown one supervised compile contract with normalized artifacts, diagnostics, executable provenance, and capabilities.
- Added first-class Typst projects with editor support, parsing and indexing, templates, AI context, preflight integration, and PDF compilation.
- Added Markdown projects through managed Pandoc with bundled Tectonic, citeproc bibliography support, document conversion exports, templates, indexing, AI context, and PDF compilation.
- Added pinned, checksum-verified Typst, Pandoc, and Tectonic acquisition with exact archive-member extraction and cross-platform release smoke infrastructure.

### Changed

- Reduced startup payloads by loading Harper as WebAssembly on demand, consolidating PDF rendering onto one worker, and deferring editor, preview, and AI surfaces until they are opened.
- Added enforced production bundle budgets for JavaScript, CSS, Harper WebAssembly, and PDF worker count.
- Verified 151 native macOS E2E scenarios with zero retries/skips and recorded
  final production bundle measurements.
- Improved keyboard, focus, labeling, and semantic control behavior across dialogs, menus, project cards, search, preflight, tooltips, and editor surfaces.
- Positioned 0.2.5 explicitly as an unsigned developer beta and documented updater failure behavior and manual rollback.
- Limited supported release targets to macOS Apple Silicon, Windows x64, and Linux x64, removing unsupported macOS downloader and CI paths.
- Aligned public and private documentation with authenticated encrypted local storage for AI, GitHub, and MCP credentials, including its same-user threat-model limitation.
- Generalized templates, AI tools and prompts, preflight coverage, formatting, citations, exports, SyncTeX, figures, and UI controls around typed engine capability flags.
- Strengthened project trust boundaries with transactional creation, persisted-engine validation, exact export authorization, safer archive extraction, and fail-closed capability loading.
- Improved release trust through consistent AGPL documentation, dependency auditing, accessibility fixes, PDF lifecycle cleanup, bounded caches and logs, serialized chat persistence, and supervised process-tree termination.
- Preserved cross-platform behavior with managed compiler discovery and installation, native Windows atomic chat replacement, and platform-specific process cleanup.

### Fixed

- Restored PDF rendering on Windows WebViews that do not yet provide
  `Uint8Array.prototype.toHex`, including the worker used by native preview and
  diagram rasterization.
- Prevented command palette, omnibar, compile, SyncTeX, and shortcut-reference
  accelerators from firing while a tour is active, while keeping text editing,
  clipboard chords, macOS Option characters, and Windows AltGr usable in the
  required project-name field.
- Fixed tour navigation across skipped or late-mounted targets, template-dialog
  back navigation, cover-color selection feedback, Settings and AI tooltip
  placement, stale backdrops, missing-target recovery, and active-target blur.
- Preserved MCP bearer tokens across enable and restart, avoided publishing
  phantom running state after startup failure, and serialized rapid server
  actions.
- Preserved the native macOS Edit menu and Command-Q accelerator so undo, redo,
  cut, copy, paste, select all, and quit continue to work in WKWebView and
  CodeMirror.
- Fixed modal and popover layer cleanup after project details, export history,
  tours, and nested filter controls close.
- Fixed diagram edge edits clearing selection and hiding the style pane; dotted
  lines, arrow direction, routing, and connection-side anchors now carry through
  to generated TikZ.
- Fixed a race where chat submitted immediately after saving custom AI
  instructions could use the previous persisted prompt.

- Added native E2E coverage that verifies source edits, full replacements, and reversions change the compiled PDF, with extraction failures reported instead of accepted as blank output.
- Serialized encrypted-secret transactions across threads and processes, made first-run key creation atomic, eliminated shared temporary paths, and surfaced corrupted GitHub and MCP secret storage instead of treating it as missing credentials.
- Removed repeated OS authorization prompts for AI providers by moving AI credentials into an authenticated encrypted owner-only local store.
- Made interrupted E2E runs release their process tree, port, socket, and shared runner lock, with bounded TERM-to-KILL escalation.
- Reused checksum-validated sidecar archives without executing untrusted existing binaries or downloading trusted assets again.
- Removed pipefail-sensitive version probes and tightened E2E recovery, error-boundary, palette, and settings selector coverage.
- Verified and replaced native E2E sidecars before execution, closed runner ownership races, and limited cleanup to the process tree started by each run.
- Restored stable settings automation coverage for editor font and default project layout controls.
- Applied the PDF worker compatibility layer to one-shot page rasterization, preventing diagram and image previews from hanging in older native WebViews.
- Prevented overlapping desktop E2E runners from sharing and terminating the same app bridge by acquiring an atomic process-owned runner lock before sidecar setup or process cleanup, then removing only the bridge socket whose filesystem identity belongs to that run.
- Bound delayed streaming chat snapshots to their originating chat so opening or starting another conversation cannot redirect a pending save.
- Normalized bare AI-generated TikZ commands into complete `tikzpicture` environments before isolated preview and document insertion.
- Preserved streamed model reasoning in tool-call continuation requests so reasoning providers can reliably process real tool results.
- Made template creation and appearance-settings E2E flows wait for visible application readiness before performing real user interactions.
- Made the Vim persistence journey establish its initial state through the command palette when WebView preferences survive an interrupted run.
- Kept compile failures visible in the preview status before any successful compile and made the real error-recovery journey restore its document after failed assertions.
- Reused validated PDF page text when rendering selectable layers, preventing a second pdf.js worker stream from leaving text selection and inverse SyncTeX blank after a successful canvas render.
- Refreshed capability-gated command palette entries after engine metadata or the active source file changes.
- Replaced modal E2E shortcuts through hidden DOM state with independent keyboard and focus-restoration flows available to users.
- Restored an accessible Home label on the editor control that returns to the project library.
- Prevented the file tree from returning an unstable empty Zustand snapshot while engine metadata loads, which crashed the project editor with a maximum update-depth error.
- Added checksum-pinned Typst acquisition for ARM Linux development hosts.
- Corrected the managed Windows Pandoc archive member to `pandoc-3.9.0.2/pandoc.exe` and added exact ZIP extraction regressions for valid, basename-only, wrong-version, and unsafe paths.
- Rejected symlinked or reparse-point project build directories before artifact cleanup, compiler execution, or output writes.
- Replaced Typst code-string masking with a linear lexical scan that remains bounded on marker-heavy lines.
- Deferred the initial preview compile until document engine metadata is loaded.
- Restored PDF pinch and Ctrl-wheel zoom after compiled output first appears.
- Limited editor bold and italic shortcuts to source files owned by the project engine.
- Restored the checksum-pinned Pandoc and Tectonic pipeline on ARM Linux.
- Kept the last successful PDF visible while recompiling and after compiler failures.
- Prevented delayed main-document updates from overwriting a newly opened project's engine state.
- Prevented the advanced-settings toggle from resetting the selected settings section.
- Limited Typst string masking to code expressions, preserving references in paired quotes, measurement quotes, and markup after code.
- Added Markdown-aware spell and grammar masking for code, links, URLs, and math while preserving percent prose.
- Restricted AI figure mode to LaTeX-capable projects.
- Restored accessible-source preparation before a PDF has been compiled.
- Removed contradictory compiled-PDF guidance from unsupported reference checks.
- Made stale build-artifact cleanup tolerant of transient file locks without hashing normal successful output or accepting unverifiable stale output.
- Moved compiler command preparation and Markdown dependency discovery off the asynchronous executor after compile request coalescing.
- Made bounded compiler-log truncation safe at multibyte UTF-8 boundaries.
- Fixed inline Typst raw highlighting and limited heading highlighting to line starts.
- Excluded email domains from Typst references and corrected Markdown heading spans and Setext detection.
- Indexed `.ltx` and `.latex` sources alongside `.tex` files.
- Limited LaTeX insertion commands and the LaTeX toolbar to active engine source files.
- Unified app and template modal coordination so only the top dialog handles Escape, backdrop input, focus containment, and restoration.
- Repositioned visible tooltips when their labels change.
- Released compile intent after failed Pandoc setup and invalidated pending compile results on reset.
- Deferred source preflight until engine metadata is loaded.
- Persisted AI token usage to the originating project when a run finishes after a project switch.
- Serialized chat mutations and durable saves per project, including cache-miss races and repeated Windows file replacement.
- Preserved combined chat messages and token usage when synchronous edits arrive before an earlier save promise resolves.
- Avoided probing the managed Pandoc binary twice.
- Kept exact-path export reveal authorization reusable within the session and raised its bounded capacity.

## [0.2.4] - 2026-07-14

### Added

- MCP server: expose the built-in agent tools to external MCP clients with token
  auth and in-app approvals, a read-only mode, and three approval policies
  (confirm everything, auto-approve edits, or trust the connection). See
  [docs/mcp.md](docs/mcp.md).
- Automatic Git commits: every successful compile snapshots the project, and
  edits commit on their own after a short quiet period, under generated
  "Update: `<files>`" messages. Automatic commits pause while the Source
  Control panel is open, so manual staging is never disturbed.
- Agentic AI assistant: the chat panel plans multi-step work as a live todo
  checklist, keeps sticky per-project memory across chats and restarts, and
  shows a running input/output token count with a rough cost estimate as it
  streams.
- PDF vision check: the assistant can rasterize chosen PDF pages and inspect the
  rendered layout with a vision model (`verify_pdf_pages`), gated by a new
  "Allow PDF page capture" setting.
- Floating assistant: pop the assistant out of the rail into a draggable,
  resizable card over the editor, and dock it back. One shared conversation
  whether floated or docked.
- Inline AI edit: rewrite a selection in place from a prompt (Cmd/Ctrl+L) with a
  red/green preview, and hand off into the full chat agent when the change grows.
- Diagram editor: canvas zoom controls, a shape inspector, and inserting a
  drawing as editable TikZ (with a figure PNG) in the document.

### Fixed

- Recover from a wedged pdf.js worker in the PDF preview: retry on a fresh
  worker, probe the text pipe, and fall back to main-thread rendering, so text
  selection and inverse SyncTeX keep working late in a long editing session.
- Windows and Linux parity: process spawns no longer flash a console window,
  and asset downloads, path handling, file-manager reveal, the updater,
  secret-file permissions, and keyboard-shortcut labels behave correctly off
  macOS.

## [0.2.3] - 2026-07-11

### Changed

- **License changed from Apache-2.0 to AGPL-3.0-or-later.** Oleafly stays free
  and open source; the AGPL's network copyleft means anyone who distributes or
  hosts a modified version must share their source under the same license.
- **The frontend is now a pnpm workspace.** Feature engines moved into nine
  `@openleaf/*` packages (latex, ai-core, registry, editor, preview, diagram,
  preflight, ai-tools, templates) behind injected ports, and the app shell's
  rail tabs, palette/omnibar commands, and AI toolsets are now registered
  through a contribution registry instead of hard-wired lists. No user-facing
  behavior changed; see docs/architecture.md.

### Fixed

- The AI assistant's `toggle_theme` tool now actually switches the theme (its
  event had no listener before).
- Reasoning models over the Z.AI and DeepSeek providers no longer have their
  replies aborted mid-thought: their reasoning stream was dropped by the strict
  OpenAI provider, which starved the stall watchdog.
- The thinking indicator now shows for the whole AI run instead of appearing
  only after the first token, and a reply interrupted by closing the panel
  leaves a visible notice instead of vanishing.
- Renaming a file from the tree's context menu no longer closes its input box
  before you can type (the menu's closing focus jump committed the old name).
- Edits made within a second of closing or reloading the app are no longer
  lost; pending autosaves flush on the way out.
- The diagram composer and AI figure preview no longer freeze after a
  successful compile: PDF rasterization reuses one render worker with a
  watchdog instead of spawning a fresh one per preview (which could wedge).
- Requesting a recompile while a compile is already running now queues one
  rerun instead of being silently dropped, and stacked-up stale compile
  requests are skipped instead of running one after another.
- Forward SyncTeX jumps land reliably right after a recompile (the jump now
  retries while the preview's page registry rebuilds).
- A compile that hangs (for example on a stalled package download) is now
  killed after five minutes and reported, instead of blocking every following
  compile forever.
- Font files opened from the tree show a binary-file notice instead of a
  broken text editor, and settings deep-links open the requested section.

### Added

- **Library hover previews** - hovering a compiled project's book slides in a
  page-1 preview of its PDF, so you can tell documents apart at a glance. A
  bookmark-only filter sits beside the search box, and an appearance setting
  turns hover previews off.
- **Auto-compile on open** - opening a project whose layout shows the PDF pane
  compiles it immediately, so the preview is fresh without pressing anything.
- **Live reasoning view** - thinking models stream their reasoning into an
  auto-expanding card that collapses to "Thought for Ns" when the answer
  starts, and each reasoning phase interleaves with the tool calls it led to.
- **Copy button on chat bubbles** - hover any message to copy it.
- **Draw with AI (figures)** - turn a prompt or a selected paragraph into a
  publication-quality figure. The assistant drafts TikZ, compiles just the figure
  in isolation, and (on vision-capable models) looks at the rendered result to fix
  overlaps and spacing before inserting editable LaTeX at your cursor plus a
  `figures/<name>.png` copy. Text-only models refine from the compile log while you
  review the figure in the approval card. Open it from the spark icon in the AI
  panel, the omnibar ("Generate a figure with AI"), or right-click "Generate figure
  from selection".
- **Insert diagram (visual editor + code)** - a full-height composer beside the
  compile button (and in the omnibar) with a **Draw** tab (a React Flow visual
  editor: drag shapes, connect arrows, style colors, snap-to-grid, undo/redo) that
  generates clean TikZ live, and a **Code** tab (LaTeX-highlighted editor with a
  TikZ snippet toolbar). Compile to a live preview, then insert as vector code or a
  saved PNG (with scale and transparent-background options). Drawn diagrams
  round-trip: the saved `figures/<name>.tikz` embeds the model, so **Load** re-opens
  it fully editable. No AI required, works offline.
- **Image files render in the editor** - opening a `.png`, `.jpg`, `.svg`, etc.
  now shows the actual image instead of loading its bytes into the text editor.
- **AI run timeout** - a chat/figure run that gets no response from the provider
  for 90 seconds now aborts itself with a clear message instead of spinning
  forever, and the "thinking" indicator surfaces a model's reasoning phase.
- **Command omnibar** - the search bar (Cmd/Ctrl+Shift+F, from anywhere) is now a
  Raycast-style palette: it finds your projects first, searches inside documents,
  and runs commands. Slash commands scope it: `/create` opens the template
  gallery, `/projects` searches projects, `/docs` searches document text, `/refs`
  opens references, `/theme` toggles the theme, and `/settings` opens settings.
  New projects can be created from anywhere, including inside a project.
- **Appearance preferences** - set a global app font size that scales the whole
  interface, pick the app and editor fonts (VS Code style), choose which view a
  project opens in (split, editor, or PDF), and whether the file tree shows on
  open.
- **Template name hints** - the project-name field suggests a fitting placeholder
  per template (an IEEE paper hints "Attention Is All You Need", a resume hints a
  person's name, and so on).
- **PDF compile progress** - the preview shows an animated progress readout while
  the first compile runs.
- **Template gallery** - creating a project now opens a browsable gallery,
  organized by category (CVs & Resumes, Journals & Conferences, Theses & Reports,
  Books, Presentations, Posters, Letters), with search, an ATS-friendly filter,
  and a page-1 preview of every template. Choose a template, then name the project
  and pick a cover color. The starter set includes clean ATS-friendly resumes, a
  polished software engineer resume, a Modern resume in the Lato typeface, and a
  photo-and-sidebar design resume; a full worked IEEE paper, ACM and Elsevier
  journal articles, and a minimalist academic article; a thesis/report, a book, a
  Beamer deck, a research poster, a homework assignment, a two-column newsletter, a
  monthly calendar, a bibliography starter, and a formal letter, covering the full
  range of categories you would find in an online template gallery.
- Templates now ship as editable on-disk source files (a bundled resource folder
  per template with a manifest), so the catalog can grow without code changes.
- **On-demand fonts.** Richer templates use premium open-source fonts (Lato, PT
  Sans, PT Serif) that are downloaded only when needed, keeping the installer
  small. When you create such a template, the fonts are fetched (with progress)
  and copied into the project's `fonts/` folder, so the document stays
  self-contained, portable, and compiles offline. A new Settings, Offline &
  Downloads section lets you pre-download fonts or remove them to free space.

- **More export formats, matched to the document.** Export now offers plain text
  alongside Word, HTML, and Markdown, and shows format options that fit the
  document: presentations (Beamer) can export to PowerPoint (`.pptx`), with each
  frame becoming a slide, and books, reports, and theses can export to EPUB
  (`.epub`) with a table of contents. HTML export is now a single self-contained
  file with math rendered as MathML.

### Changed

- The PDF preview's fullscreen now preserves your current view: in split view it
  fullscreens the whole window (editor and PDF, scrollable), and PDF-only view
  still gets the immersive presentation mode.
- A project's cover color is now saved to its `project.json` on disk, so it
  travels with the project across machines instead of living only in the browser.
- The preview toolbar's zoom buttons use magnifier icons.
- The full end-to-end test suite now runs in CI on macOS, Linux, and Windows
  against the real app, and the repository gained dependency, security-audit,
  and license gates (Dependabot, CodeQL, cargo-deny).

## [0.2.2] - 2026-07-10

### Added

- **Source tree: folders and drag & drop** - create a file or folder inside a
  folder (right-click the folder, or select it and use the New buttons), nest
  folders to any depth, and drag files and folders in and out of folders to
  reorganize. Moving an open file keeps its tab and unsaved changes.
- **PDF page navigation** - the preview toolbar now shows the current page and
  total (like "6 of 100"), with previous and next buttons and a jump-to-page
  box, next to the zoom controls, so you can move through long documents without
  scrolling.
- **PDF view layouts** - a view toggle in the preview toolbar switches between
  single-page and two-page (spread) continuous scroll, like a desktop PDF
  reader.
- **Pinch to zoom the PDF** - a trackpad pinch zooms the preview in and out
  (only over the PDF area), alongside the existing zoom buttons.
- **Smooth large documents** - the PDF preview is virtualized: it only renders
  the pages near the viewport (with a hard cap, evicting the farthest), so a
  hundreds-of-pages thesis or book scrolls smoothly with bounded memory.
- **Auto-citation** - add a reference by pasting a DOI, arXiv id, or URL (fetched
  directly), or by typing a paper title to search Crossref and pick a result.
  Oleafly appends a correctly-keyed BibTeX entry to your project's .bib
  (deduplicated by DOI, so the same paper is never added twice) and inserts the
  \cite at your cursor. Open it from the command palette ("Add citation") or the
  citation button in the editor toolbar. Only the identifier or title is sent, to
  doi.org, arXiv, or Crossref, and it respects offline mode.
- **Duplicate bibliography detection** - the References check now flags two `.bib`
  entries that share a DOI (the same paper under two keys), and a References
  button was added to the sidebar rail to reopen the find-references results.

- **Code intelligence (project index)** - Oleafly now builds a live index of the
  whole project (sections, `\label`s, `\ref`/`\cite`s, `.bib` entries, `\newcommand`
  macros, theorems, glossary entries, and the `\input` graph). It powers:
  go-to-definition (F12 or Cmd/Ctrl-click) that jumps from a `\ref`, `\cite`, or
  macro use to its definition across files; find-references (Shift-F12) that lists
  every use in a side panel; and rename-refactor (F2) that renames a label,
  citation key, or macro and updates every use project-wide, with a collision
  check. The AI assistant also gains a project_map tool so it can reason about the
  whole document, not just the open file. The index rebuilds from an in-memory
  cache as you type, so it stays fresh without slowing editing. Hovering a
  reference shows what it points to, and Cmd/Ctrl-hover underlines it as a link.
- **VSCode-style find and replace** - `⌘F` now opens a compact widget with icon
  toggles for case, whole-word, and regex, a live match count, prev/next and
  select-all, and a collapsible replace row.
- **Code folding** - click the gutter arrow to collapse a `\begin...\end`
  environment or a section that folds until the next same-or-higher-level section.
  fold and unfold at the cursor with `Ctrl ⇧ [` / `Ctrl ⇧ ]`.

- **Preflight: ATS and accessibility checks** - a new Preflight panel (shield
  icon in the sidebar). It opens instantly and, like a page-speed report, lets
  you pick which checks to run: ATS readiness (for resumes) and Accessibility
  (for research and published PDFs), pre-selected to match your document. Run on
  demand and it reads your source and compiled PDF and reports how ready the
  document is: an ATS-readiness score and an accessibility score, flagging issues
  like two-column layouts, missing image alt text, icons that hide contact info,
  garbled ligatures, and missing PDF language or title, plus a "what the reader
  sees" plain-text preview of the compiled PDF. Source-level issues also appear
  as inline squiggles in the editor. Checks are a readiness aid, not a formal
  accessibility certification.
- **Preflight: what a parser extracted** - for resumes, Preflight now simulates
  what an Applicant Tracking System pulls from your compiled PDF: the name,
  email, phone, and links it captured, and which standard sections (Experience,
  Education, Skills, and so on) it could detect, so you can see at a glance if a
  parser would miss your contact details or work history.
- **Preflight: output accessibility verdict** - after compiling, Preflight gives
  a clear answer on whether the PDF is Section 508 / PDF-UA ready. When a tagged
  PDF is present it audits the tag tree (figure alt text, table headers, heading
  nesting); on untagged output it says so plainly instead of leaving you
  guessing. Findings are now grouped into Source and Compiled output.
- **Preflight: prepare for accessible export** - one click rewrites your
  document into a form a tagging engine can turn into a Section 508 / PDF-UA
  ready PDF: it adds the required \DocumentMetadata first line, unicode-math,
  and alt-text placeholders, and warns about packages that break tagging. It
  shows every change before you apply it, so nothing happens without your
  say-so. Compile the prepared source with LuaLaTeX (TeX Live 2025 or newer),
  then let Preflight verify the tagged output.
- **Optional LuaLaTeX engine for tagged export** - a new Settings, LaTeX Engine
  section. Oleafly uses a LuaLaTeX / TeX Live you already have, or installs
  TinyTeX (about 100 MB) on demand, in your home folder with no admin rights,
  and lets you delete it to free space. A built-in package manager (tlmgr) adds
  or removes LaTeX packages, with each package tagged for tagging compatibility.
  With an engine present, Preflight can compile a tagged PDF and verify it in one
  step. The default Tectonic engine is unchanged for everyone who does not need
  tagging.

### Fixed

- **Editor clipboard on macOS** - Cmd+C / Cmd+V / Cmd+X / Cmd+A work in the
  editor again. The custom application menu had replaced the default one and
  dropped the native Edit menu whose predefined items bind those shortcuts.
- **Precise inverse SyncTeX** - Cmd/Ctrl-clicking a word in the PDF now places
  the cursor on that exact word in the source, instead of the start of the line
  (which often landed on a `\begin`/`\end`).
- **Editor and settings polish** - removed the redundant filename row under the
  editor toolbar (the open tab already shows it); in Settings, Help & About the
  Documentation link opens the docs site and License opens the LICENSE file.
- **Copy a folder** - "Make a copy" now recursively copies a folder and its
  contents; it previously only worked on files (and silently failed on folders).
- **Editor tabs: activation and order** - clicking a file (in the source tree or
  its tab) now makes it the active view; with a git diff open, the file used to
  open behind the diff and never activate. File and diff tabs also share one
  strip in the order they were opened, instead of files-left / diffs-right, and
  re-opening a tab keeps its position.

## [0.2.1]

### Added

- **Dedicated update window** - when a new version is available, Oleafly opens
  its own branded, frameless window (instead of a native OS dialog) showing the
  changelog for the new version, with a one-click Update now that downloads,
  installs, and restarts.
- **Streamlined macOS menu** - the menu bar now shows a single Oleafly menu
  with About Oleafly, Check for Updates, and Quit.
- **Update-check indicator** - the About panel now flags when an automatic
  update check has failed, so an otherwise-silent failure is visible.

### Changed

- **Release notes come from the changelog** - the update window and the GitHub
  release now lead with what actually changed (drawn from this file), with
  install help as a link rather than the headline.

## [0.2.0]

### Added

- **Diff-preview approval for agent edits** - when the assistant proposes a
  `write_file`, `replace_in_file`, or `create_file` change, the approval prompt
  now shows a real red/green diff of exactly what will change instead of a
  one-line summary. Approve or reject decisions leave a persistent trace in the
  chat (an Approved / Rejected badge on the tool step).
- **Custom AI instructions** - Settings → AI Assistant has a field for your own
  system prompt. It is sandboxed inside our prompt as untrusted preferences, so
  it tunes the assistant's behaviour without being able to override safety, the
  available tools, or reveal the built-in prompt.
- **Inline project rename** - click the project title in the top bar to rename
  it in place, with Save (Enter) and Cancel (Esc); clicking away cancels.
- **Developer context menu** - during `tauri dev`, right-clicking anywhere
  offers Refresh App and Inspect. It is stripped from production builds.

### Changed

- **Release notes render as markdown** - the in-app update prompt now formats
  release notes (headings, lists, links, code) instead of showing raw markdown.
- **Friendlier AI assistant** - the assistant now has a warmer personality, asks
  clarifying questions, and never uses em dashes.
- **AI provider settings collapse** - each provider is an accordion, and the
  active provider badge sits on the right.
- **Compile opens split view** - compiling while the PDF pane is closed now
  switches to split view so the result is visible.
- **Renamed panels** - "File Tree" is now "Source Tree" and "Editor View" is now
  "Source View".
- **No em dashes** - removed em dashes from all user-facing copy and AI output.

## [0.1.1]

### Fixed

- **Inverse SyncTeX across multiple files** - Cmd/Ctrl-clicking the PDF opens the
  correct source file (an `\input` child) before jumping to the line.

## [0.1.0]

### Security

- **Path traversal fixed** - file commands now reject absolute paths and
  validate project ids, so a crafted path or id can no longer read, write, or
  delete files outside a project directory. Added symlink-escape defense.
- **Reduced webview privileges** - removed the unused `shell:allow-execute` and
  `shell:allow-spawn` capabilities; the LaTeX compiler runs Rust-side and never
  needed them.
- **Content Security Policy** - added a restrictive CSP (`script-src 'self'`,
  `object-src 'none'`) as defense-in-depth against script injection.
- **GitHub token hardening** - the token is no longer embedded in git remote
  URLs (where it could appear in `ps`/reflogs); it's now supplied to `git` via
  an environment-backed credential helper.
- **GitHub token never enters the webview** - the authenticated GitHub REST
  calls (current user, list/create repos) now run in the Rust core, which reads
  the token from disk; `get_config` no longer returns the token to the
  frontend (only a `github_connected` flag). A webview/XSS compromise can no
  longer read or exfiltrate the token.
- **Config written securely** - `config.json` (GitHub token, AI keys) is now
  written atomically at mode `0600` from creation, closing the brief
  world-readable window left by the previous write-then-chmod approach.
- **Hardened shell-out & parsing** - the pandoc export passes `--` before the
  document path so a crafted filename can't be read as a flag; several
  `unwrap()`s on untrusted input (git porcelain, SyncTeX/`f64` sorts) are now
  panic-safe.

### Added

- **AI edit approval** - when the assistant wants to write, replace, delete, or
  rename a file, it now pauses and asks for your approval inline (approve /
  reject) before touching disk. Non-destructive tools (read, compile, search)
  still run automatically.
- **Chat attachments** - attach images or files to a message to the AI from the
  composer (images need a vision-capable model). Only lightweight metadata is
  stored in history; the bytes never touch the localStorage quota.
- **Error & success toasts** - user-triggered actions (export, download,
  create/fork/delete project, save PDF) now surface failures as a visible
  toast instead of only writing to `~/.openleaf/app.log`. Lightweight,
  dependency-free (`notifyError` logs *and* toasts).
- **In-app auto-updates** - Oleafly checks for new releases on launch (and via
  About → Check for updates), then downloads, signature-verifies, installs, and
  restarts. Releases now ship signed updater artifacts and a `latest.json` feed.
  See `docs/updates.md`.
- **Frontend lint gate** - Biome runs in CI (`pnpm lint`), blocking on
  correctness errors while surfacing an accessibility/style backlog as
  non-blocking warnings.
- Continuous integration (frontend build + Rust tests) on every PR; the Rust
  job now blocks on `cargo fmt --check` and `cargo clippy -D warnings`, and the
  frontend job runs the Biome lint gate.

### Fixed

- **Offline compile crashing with "unexpected argument '--only-cached'"** - the
  offline-mode flag was placed before Tectonic's `compile` subcommand instead of
  after it. Fixed and covered by tests.
- **GitHub push failing with "Repository not found"** on machines that already
  have a cached `github.com` credential (macOS keychain or a global git
  credential helper). Git consulted that stale/other-account credential before
  our token; auth failed and GitHub masked it as a 404. Push/pull now reset the
  credential-helper chain so only Oleafly's token is used.

### Changed

- **License changed from MIT to Apache-2.0**, © Prajwal Murthy and
  contributors. Still permissive (free for commercial and open-source use) but
  with stronger, explicit attribution (a `NOTICE` file redistributors must
  keep) and a patent grant. Harper is added to the credits.
- **Faster PDF preview** - compiled PDFs now transfer over IPC as raw bytes
  instead of base64 (drops the ~33% size inflation and a main-thread decode on
  every compile).
- **Smoother large documents** - the grammar/spell pass is skipped above a
  generous size threshold so a book-length file no longer janks the editor.
- Cross-platform release pipeline producing downloadable installers for macOS
  Apple Silicon, Windows x64, and Linux x64.
- Contributor docs: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`,
  issue/PR templates.
- Regression tests for path sandboxing (`resolve_within`, `validate_project_id`).

## [0.1.0]

- Initial release: local-first LaTeX & resume authoring with Tectonic
  compilation, SyncTeX, Git integration, GitHub sync, and bring-your-own-key AI
  assistance.

[Unreleased]: https://github.com/Oleafly/Oleafly/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/Oleafly/Oleafly/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Oleafly/Oleafly/compare/v0.4.15...v0.5.0
[0.4.15]: https://github.com/Oleafly/Oleafly/compare/v0.4.14...v0.4.15
[0.4.14]: https://github.com/Oleafly/Oleafly/compare/v0.4.13...v0.4.14
[0.4.13]: https://github.com/Oleafly/Oleafly/compare/v0.4.12...v0.4.13
[0.4.12]: https://github.com/Oleafly/Oleafly/compare/v0.4.11...v0.4.12
[0.4.11]: https://github.com/Oleafly/Oleafly/compare/v0.4.10...v0.4.11
[0.4.10]: https://github.com/Oleafly/Oleafly/compare/v0.4.9...v0.4.10
[0.4.9]: https://github.com/Oleafly/Oleafly/compare/v0.4.8...v0.4.9
[0.4.8]: https://github.com/Oleafly/Oleafly/compare/v0.4.7...v0.4.8
[0.4.7]: https://github.com/Oleafly/Oleafly/compare/v0.4.6...v0.4.7
[0.4.6]: https://github.com/Oleafly/Oleafly/compare/v0.4.5...v0.4.6
[0.4.5]: https://github.com/Oleafly/Oleafly/compare/v0.4.4...v0.4.5
[0.4.4]: https://github.com/Oleafly/Oleafly/compare/v0.4.3...v0.4.4
[0.4.3]: https://github.com/Oleafly/Oleafly/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/Oleafly/Oleafly/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/Oleafly/Oleafly/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/Oleafly/Oleafly/compare/v0.3.13...v0.4.0
[0.3.13]: https://github.com/Oleafly/Oleafly/compare/v0.3.12...v0.3.13
[0.3.12]: https://github.com/Oleafly/Oleafly/compare/v0.3.11...v0.3.12
[0.3.11]: https://github.com/Oleafly/Oleafly/compare/v0.3.10...v0.3.11
[0.3.10]: https://github.com/Oleafly/Oleafly/compare/v0.3.9...v0.3.10
[0.3.9]: https://github.com/Oleafly/Oleafly/compare/v0.3.8...v0.3.9
[0.3.8]: https://github.com/Oleafly/Oleafly/compare/v0.3.7...v0.3.8
[0.3.7]: https://github.com/Oleafly/Oleafly/compare/v0.3.6...v0.3.7
[0.3.6]: https://github.com/Oleafly/Oleafly/compare/v0.3.5...v0.3.6
[0.3.5]: https://github.com/Oleafly/Oleafly/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/Oleafly/Oleafly/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/Oleafly/Oleafly/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/Oleafly/Oleafly/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/Oleafly/Oleafly/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Oleafly/Oleafly/compare/v0.2.8...v0.3.0
[0.2.8]: https://github.com/Oleafly/Oleafly/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/Oleafly/Oleafly/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/Oleafly/Oleafly/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/Oleafly/Oleafly/compare/v0.2.3...v0.2.5
[0.2.3]: https://github.com/Oleafly/Oleafly/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/Oleafly/Oleafly/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Oleafly/Oleafly/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Oleafly/Oleafly/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/Oleafly/Oleafly/releases/tag/v0.1.1
[0.1.0]: https://github.com/Oleafly/Oleafly/releases/tag/v0.1.0
