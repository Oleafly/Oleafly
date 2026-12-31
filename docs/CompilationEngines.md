# Compilation engines

Compilation is selected by a `DocumentEngine` descriptor. Frontend controls
consume the descriptor's capabilities instead of guessing from filename
extensions. Rust owns process execution, artifact paths, diagnostics, and
engine-specific policy.

There are five engines: [LaTeX](#latex) (bundled Tectonic, or
[latexmk](#latexmk-system-tex-compatibility) with a system TeX),
[Typst](#typst), [Markdown](#markdown) through Pandoc, and [Quarto](#quarto)
and [Calepin](#calepin) for documents that run R, Python or Julia code.

<div align="center">
  <img src="assets/readme/compile-engines.png" alt="Oleafly Engines settings showing LaTeX, Typst, Markdown, and managed TeX distributions" width="100%" />
</div>
<p align="center"><em>Choose the engine that matches the document and its toolchain needs.</em></p>

## LaTeX

- Default engine: bundled Tectonic sidecar.
- Supports multi-file projects, images, bibliography files, SyncTeX, and
  cached/offline compilation when packages are available.
- **First compile:** the installers carry `resources/tex-starter/tex-starter.tar.zst`,
  947 files (15 MB packed) that the built-in templates and common papers need.
  Before the first compile, `src-tauri/src/tex_starter.rs` unpacks it into
  Tectonic's cache and adds only what's missing, so most documents compile without
  a connection. Tectonic downloads anything else when a document asks for it, and
  fetches the names on a `.prefetch` list in its cache in bulk. Before the first
  online compile, Oleafly writes that list from
  `crates/oleafly-core/resources/tectonic-prefetch.txt`, unless the cache already
  has one. The command line and builds without the pack use only the list.
- **Changing the pack:** compile the built-in templates and the documents in
  `scripts/tex-starter/documents`, each with a fresh `TECTONIC_CACHE_DIR`. Put
  every file name from the caches' `data/<digest>` folders into
  `scripts/tex-starter/files.txt`, sorted with `LC_ALL=C sort -u`. Then run
  `node scripts/fetch-tex-starter.mjs`. It stops with the new checksum, which goes
  into `TAR_SHA256` in that script. Update the package list in
  `src-tauri/resources/licenses/tex-starter-SOURCE.md` too. To regenerate the
  prefetch list, run
  `node scripts/tectonic-prefetch-list.mjs <cache dirs> > crates/oleafly-core/resources/tectonic-prefetch.txt`
  on the same caches.
- The bundle comes from Oleafly's mirror. If the mirror fails, even on a warm
  cache, Oleafly compiles again against the upstream bundle and says so in the
  log. In offline mode, a file that isn't cached yet gets its own message, which
  names the file when the log does.
- **Which document compiles:** a `% !TEX root` comment in the open file wins.
  Otherwise, with Follow the open file chosen under Compile target in the
  compile menu (the default), an open `.tex` file with its own `\documentclass`
  and `\begin{document}` compiles by itself, and a file that another document
  includes compiles that document. The include check uses the compilation units
  in [architecture.md](architecture.md#compilation-units), so it needs two or
  more documents in the project. When several documents include the file, the
  main document wins, then the last document you had open. `standalone` and
  `subfiles` classes count as parts, so a figure or a subfile compiles the main
  document. While a non-LaTeX file such as a `.bib` is open, the last document
  stays the target until its tab closes. Always the main document keeps only
  the `% !TEX root` rule. The choice is saved on this computer and exported in
  the settings file as `engine.compile.followOpenFile`. The code is in
  `src/lib/tex-root.ts`.
- **Where paths start:** LaTeX, Typst and Markdown resolve a document's files
  from the folder that document is in. With `v2/main.tex` as the main document,
  `\input{sections/intro}` opens `v2/sections/intro.tex`, even when the project
  root has a `sections/intro.tex` too. Tectonic searches that folder first.
  latexmk, PhiTeX and the tagged LuaLaTeX build run from it. LaTeX and Markdown
  then try the project root, so `\input{v2/sections/intro}` and a `refs.bib` kept
  in the root still work. `../` paths work while they stay inside the project.
  Quarto runs in the document's folder, or in the folder that holds its
  `_quarto.yml`.
  `compile_dir` in `project.json` picks another folder for the main document it
  is saved with, and choosing a different main document clears it. If the main
  document's folder is a symbolic link, paths start from the project root. The
  rule is `compile_dir_for` in `crates/oleafly-core/src/detect.rs`.
- **biblatex / Biber:** Tectonic's bundle ships biblatex 3.17, which requires
  Biber 2.17. Oleafly packages a pinned `tectonic-biber` sidecar (see
  `scripts/fetch-biber.sh`) and puts its directory on `PATH` for the compile
  child. Tectonic starts in a scratch folder rather than the project, because it
  looks for `./tectonic-biber` in its working directory before it reads `PATH`.
  The fetch step also patches the Perl inside Biber
  (`scripts/biber/harden-biber.mjs`), because Biber takes options and code-like
  text from what the document writes. **Primary path:** Tectonic discovers `tectonic-biber` mid-build and
  runs it itself. **Recovery path:** if a `.bcf` is left without a usable
  `.bbl` (PATH miss, mid-build tool failure), Oleafly runs the same sidecar via
  the supervised process helper (timeout + cancel) and re-typesets once. This
  avoids GUI `PATH` misses and system-Biber version skew.
- Compile logs are normalized into editor diagnostics. Incomplete bibliography
  steps surface as `[Oleafly]` notes distinguishing “Biber not found” from
  “Biber/biblatex version mismatch”.
- On Tectonic and latexmk, a shipped `<main>.bbl` is used only when the project
  has no `.bib` file and the preamble doesn't use biblatex, and the log says so.
  The job name is `_oleafly_entry`, so a bibliography named with `\jobname` isn't
  found and the compile warns.
- TeX leaves out a character its font has no glyph for and still reports
  success, so a document can compile with its text gone. The log parser turns
  those lines into one warning, and a successful compile with that warning
  shows a notice once per project. Stray text in `nullfont`, which comes from
  TikZ pictures, doesn't count. On XeTeX the warning lists an `xeCJK` setup for
  the scripts it found, using fonts in the Tectonic bundle: `bsmi00lp.ttf` for
  Traditional Chinese, `gbsn00lp.ttf` for Simplified, `ipaexm.ttf` for Japanese
  and `UnBatang.ttf` for Korean. Fandol is not offered because it lacks common
  Traditional characters such as 裡. `CJKutf8` and `CJK` only work on pdfLaTeX,
  so a project that loads them on the built-in engine is also offered that
  switch.
- **Font defaults:** Tectonic compiles write `<build>/tex-defaults` and search
  it after the project, so project files win. It holds `TU` font definitions for
  Times, Helvetica, Courier, Palatino, Bookman, New Century Schoolbook and Avant
  Garde that point to TeX Gyre, which would otherwise fall back to Latin Modern.
  It also holds a `ctexopts.cfg` that makes Fandol the `ctex` default, so a
  document that sets no `fontset` gets Fandol on every system. A document that
  wants Apple fonts sets `fontset=mac`.
- **T1 encoding:** `\usepackage[T1]{fontenc}` breaks typed accents and symbols
  on a Unicode engine, so the generated entry file carries a hook that keeps
  such a document on `TU`. It runs every time `fontenc` is read, because a class
  or a font package often loads it before the document does. If the main text
  font has a T1 definition and no `TU` one, the document goes back to T1, the
  log gets `[Oleafly] T1 font encoding kept`, and the compile warns with a
  guarded `fontenc` line to paste in. If `fontenc` is read only once and the
  preamble already used such a font, for example because the font was chosen
  before `fontenc`, LaTeX has replaced the font by then. That document gets
  Latin Modern and keeps its letters. Sans and mono fonts that exist only in T1
  use T1 for themselves. The Vietnamese T5 encoding always becomes `TU`. Offline
  compiles skip this hook and `tex-defaults`.
- **Cyrillic and Greek encodings:** `\usepackage[T2A]{fontenc}` needs font files
  that the package bundle doesn't have, so
  `crates/oleafly-core/resources/tex/letters.tex` turns T2A, T2B, T2C, X2 and
  LCY into `TU` and defines commands such as `\cyra` there. If the document's
  font has no Cyrillic letters, the Cyrillic parts print in New Computer Modern
  (falling back to the prefetched Computer Modern Unicode fonts offline if New
  Computer Modern isn't cached yet).
  `tempora`, `PTSerif`, `PTSans` and `PTMono` use their own OpenType files. In
  the Greek LGR encoding, Latin letters still stand for Greek ones, and typed
  Greek letters print too. `babel` with a Cyrillic language or Greek works
  without `fontenc`. A document whose own font has the letters isn't changed.
  `mathtext` isn't loaded, because Cyrillic in formulas works without it. Offline
  compiles use this as well.
- **BibTeX:** Tectonic runs BibTeX only when the main `.aux` file contains
  `\bibdata`, and then on every `.aux` file. `\bibliography` in an `\include`d
  file, `chapterbib`, `bibunits` and `multibib` write it elsewhere, so the entry
  file adds it as a comment in the main `.aux`. For those three packages the
  BibTeX messages come from the log of each part.
- **Folder names on Windows:** Tectonic asks for `references` before
  `references.bib`, and on Windows a folder of that name stops the search with
  "Access is denied". A `LaTeX` folder hides the `latex` format itself. Oleafly
  passes such folders with `--hide`
  (`crates/oleafly-core/src/tectonic_folders.rs`).
- Optional LuaLaTeX support can prepare and verify tagged PDF output for
  accessibility-oriented workflows. It is separate from the default Tectonic
  path.
- Import scan (`@oleafly/latex` `scanImportCompatibility`) flags the
  requirements of projects written for other LaTeX setups (biblatex, minted,
  glossaries, shell-escape, fonts) when a project is opened. The same taxonomy
  (`IMPORT_COMPAT_CATALOG`) drives the compile-failure classifier
  (`classifyCompileFailure`) and the engine-picker modal, so every surface
  describes a gap in the same words.
- Some findings come only from a failed compile, because nothing in the source
  predicts them: a class that pins hyperref's `pdftex` driver, an EPS figure
  the bundled engine cannot place, a `.sty` or `.cls` the bundled TeX bundle
  does not carry, a document that fills the bundled engine's fixed memory
  (main memory, pool or save size), and a failed bundle download.
  `importCompatAction` names the one fix each entry offers: switch to pdfLaTeX
  or LuaLaTeX on system TeX and recompile, switch and then install the package,
  or just compile again. The memory finding asks for LuaLaTeX unless another
  finding needs pdfTeX itself, and the dialog stays closed when the document
  loads a package that only XeTeX runs, such as xeCJK. A failed download is
  reported on its own, never as a missing package.

### Live pages

Live pages are a second, optional way to show a document while it is being
written. They never replace the PDF: Recompile, export, sync and sharing use the
project's compiler. **When to compile** in the Recompile menu has three choices.
Manual compiles on request and Auto after a pause in typing. Live adds a tab of
draft pages that follow every key. On the PDF tab, Live compiles as Auto does.
`src/features/live-pages/availability.ts` decides where Live works, and the menu
says why when it doesn't.

`src/features/live-pages/controller.ts` starts and stops the engine of the open
document and holds what is on screen. Each engine is a `LiveSession`
(`session.ts`): it takes changed files and answers with pages, places in the
source, and the words on the pages.

#### LaTeX

Works in projects that use Tectonic.

- **Engine:** [TeXyoN](https://github.com/texyon-org/texyon), a fork of Tectonic
  that keeps running, saves checkpoints as it typesets, and starts again from
  the last one before an edit. It is a separate program under AGPL-3.0-or-later,
  downloaded the first time someone picks Live in a LaTeX project. The version, checksums and
  targets are in `src-tauri/resources/latex-live.json`. There is no build for
  Intel Macs or Linux on ARM.
- **Packages:** the download brings common packages. TeXyoN gets others from its
  own server, `bundles.texyon.org`, and keeps them in its own cache. In offline
  mode it uses only what is cached. Its packages are from TeX Live 2026, while
  Tectonic's bundle is from 2022, so a page can break a line differently.
- **What is typeset when:** `src/features/live-pages/latex/loop.ts` decides. An edit
  typesets the pages in view at once. The pages after them follow in a pause of
  200 ms, or up to 1.5 s when the document takes long. A pass from the top, which settles section numbers, references
  and the contents, runs when an edit touched one of those, after a pause five
  times as long as the last pass took. A pass is never interrupted, because the
  engine would lose its checkpoints. It waits while the reader scrolls, because
  a page can't be drawn during a pass.
- **Words:** the engine draws pictures of pages. For selecting, searching and the
  outline, it exports the pages as a PDF, and pdf.js reads that. This takes about
  0.6 s for a hundred pages and 2 s for a thousand, and nothing else runs
  meanwhile. So it happens only in a pause, after every page is typeset, and only
  when the pointer is over the pages or the search or outline is open. A page
  that changes loses its words until the next pause. TeXyoN can show some figures
  that it can't write to a PDF, mostly EPS. Such a document has no words on its
  live pages, and search and the outline say so.
- **Scrolling:** a page takes some tens of milliseconds to draw and to bring to
  the window. Pages that fly by are drawn at half their size, and again at full
  size 150 ms after the scrolling rests.
- **First pages:** TeXyoN answers its first run only after the last page, which
  takes several seconds for a thousand pages. The entry file therefore reads a
  small supplied file, `_oleafly_rest.tex`, right after page 4. On the first run
  it ends the document there, and the pages are shown. Its next version is
  empty, so the engine goes on from that checkpoint. A reader who was past those
  pages gets the whole document in one run.
- **Entry file:** the same generated entry as the Tectonic build, with a few
  lines in front. `\include` of a chapter whose folder doesn't exist only warns,
  because TeXyoN gives up on the document when it can't open the chapter's
  `.aux` file. `\tracingonline=1` is there for TikZ: TeXyoN evaluates TikZ's
  maths itself, with other last digits than TikZ, and a picture that fills its
  page could spill onto a second one. That setting makes it leave the maths to
  TikZ.
- **Bibliography:** TeXyoN doesn't run BibTeX or Biber. The live pages read
  every `.bbl` file the last PDF build left. A biblatex one is changed from
  format 3.2 to the 3.3 that TeXyoN's newer biblatex reads. When a citation is
  undefined, Oleafly builds the PDF once in the background and typesets again.
- **Shell commands** never run, so `minted` needs the PDF tab.
- **R and Julia documents** (`.Rnw`, `.jnw`) need the PDF tab too, because their
  code runs before LaTeX does.
- **Lifetime:** an engine ends a minute after the Live tab leaves the screen, or
  after ten minutes without an edit. At most three run at a time.
- **Code:** `crates/oleafly-latex-live` speaks TeXyoN's session protocol,
  `src-tauri/src/latex_live.rs` holds the sessions, and
  `src/features/live-pages/latex/` drives them. To run a folder of projects
  through the live pages and Tectonic and compare them, use
  `cargo run --release -p oleafly-latex-live --example check_templates`.

#### Typst

Works from Typst 0.13 on, the versions whose Tinymist can also tell places on a
page.

- **Engine:** `tinymist preview`, the program that also answers clicks in the
  PDF, in a process of its own (`src-tauri/src/typst_sync/live.rs`). It gets the
  project's fonts, inputs and package folders from the same command line as the
  PDF build. The editor's text goes to it as `updateMemoryFiles`, saved or not,
  one message at a time: while it typesets, newer text waits and replaces what
  waited before.
- **Drawing:** Tinymist sends the document as data, first whole and then only
  what changed. The window draws it on a canvas with typst.ts's renderer, a
  WebAssembly module. That data has no version of its own and has changed with
  every release, so there is one renderer per Typst version, pinned to the one
  that Tinymist was built with (`src/features/live-pages/typst/renderer.ts`).
  When a Tinymist version in `typst-toolchain.json` changes, check
  `tools/typst-preview-frontend/package.json` in its repository and update the
  matching `typst-renderer-*` package.
- **What the canvas can't draw:** the renderer leaves out the outlines of
  letters, which `text(stroke: ..)` draws and which many documents use for a
  bold their font doesn't have. It paints tilings black, and gradients too in
  the renderers for Typst 0.13 and 0.14. It blurs SVG figures and doesn't
  stretch an image that has `fit: "stretch"`. The renderer's SVG output has all
  of them right, so `page-svg.ts` takes the outlines from it and draws them over
  the canvas. A page with one of the others is drawn from the SVG as one
  picture. When that picture can't be read, the page stays as the canvas has it.
- **Changed pages:** drawing a page answers with a key for how it looks. A page
  with the same key is left alone. A new picture is drawn on a second canvas and
  swapped in, so the page never goes blank.
- **Words and links** come from the renderer with each page, read once typing has
  rested for 200 ms.
- **Packages:** Oleafly fetches the missing ones before it starts the live
  Tinymist, which never downloads any itself (see Packages in
  [typst-toolchain.md](typst-toolchain.md)). When an edit imports a new package,
  the editor or the PDF build fetches it, and the live Tinymist starts again to
  see it.
- **Errors:** Tinymist only says that there is one. The text comes from the
  editor's language service. When that has nothing to say, a package may still be
  on its way, so the engine starts again, up to twice. After that, or when the
  editor couldn't fetch a package, Oleafly builds the PDF once in the
  background. If that works, the pages follow, and if not, the error shows. The
  engine also starts again when it has no page 3 s after a PDF build, because it
  can hang on a package that was being unpacked.
- **Speed:** drawing takes a few milliseconds. The rest is Typst's own layout,
  which depends on the document more than on the edit.

## latexmk (system TeX compatibility)

Projects that need tools Tectonic does not orchestrate, including `minted`
(shell-escape + Pygments), `glossaries`/`makeidx` (external index runs),
`pythontex`, and shell-escape-heavy publisher classes, can pin the `latexmk`
engine instead. It drives a **system TeX distribution** (MacTeX, TeX Live,
MiKTeX, or TinyTeX) via `latexmk` while preserving Oleafly's artifact layout.

- Detection is shared by the app and `oleaflyc`
  (`crates/oleafly-core/src/tex_distro.rs`). A folder from a standard location
  such as `~/texlive/<year>`, from `PATH`, or from a generic location such as
  Homebrew's is ordered first only when it contains `latexmk`, pdfLaTeX,
  XeLaTeX, LuaLaTeX, `kpsewhich`, and Biber. Managed TinyTeX under
  `~/.oleafly/tinytex` and user TinyTeX installations follow. On a Windows
  profile whose path isn't plain ASCII, managed TinyTeX and the Biber unpack
  folder live in `%ProgramData%\Oleafly-<hash>` instead. Symlinks into TinyTeX
  remain in the TinyTeX tier. The same ordered list feeds tool lookup, Settings,
  and the compile child's `PATH`. The app also reads the login shell's `PATH`
  and, on Windows, the `Path` values in the registry.
- Settings > Engines > LaTeX marks the distribution `latexmk` runs from as
  **In use**. **Use for compiles** saves another distribution's folder as
  `tex_distribution` in `config.json`, which `oleaflyc` also reads, and that
  folder goes first while it still holds TeX tools. **Automatic** clears the
  choice.
- MiKTeX needs a Perl on `PATH` to run `latexmk`. Without one, MiKTeX moves
  behind every other distribution, so TinyTeX takes over if it is there. With
  nothing else to use, the compile stops with `tex.latexmk_needs_perl`, and
  Settings shows "latexmk needs Perl".
- The app checks the setup before it starts `latexmk`. With no TeX, or a TeX
  that has no `latexmk`, the compile stops with a setup error. Choosing a
  latexmk compiler in that state opens the engine picker with the TinyTeX offer,
  and a compile shows **Download and use TinyTeX** next to **Use Tectonic**. The
  compile runs again once TinyTeX is installed. A missing compiler or Biber gets
  its own error. These errors name the install command when Oleafly knows the
  distribution: `tlmgr install`, `sudo tlmgr install` on MacTeX, and `apt`, `dnf`
  or `pacman` for TeX from Linux packages.
- On macOS, TeX Live's Biber and the one in managed TinyTeX are universal
  binaries. Their PAR::Packer loader calls `lipo -extract_family` every time
  Biber starts. Recent Xcode's lipo rejects that flag, and a Mac without
  developer tools has no lipo at all, so Biber exits before it reads anything.
  Before a `latexmk` compile, Oleafly copies the slice for the Mac's CPU out of
  the universal file into `~/.oleafly/assets/biber/<fingerprint>/bin` (the same
  bytes `lipo -thin` would write) and puts that folder first on the child's
  `PATH`. The copy sits in that Biber's unpack folder, so pruning deletes it
  once TeX Live replaces the Biber. `oleaflyc` does the same for its `latexmk`
  runs. The in-app terminal puts the folder first on `PATH` and, unless you set
  `LATEXMKRCSYS` yourself, points it at a small rc file that names the copy.
- The TeX engine is set by "Compiler (this project)" in the compile menu,
  which saves the choice as `tex_flavor` in `project.json`. With Auto, the
  source decides: a `% !TeX program = xelatex|lualatex|pdflatex|uplatex|platex`
  magic comment wins, and `% !TeX TS-program` and `% !TeX engine` count the same
  way. Japanese classes come next: `jsarticle`, `jsbook` and
  `jsreport` use pLaTeX, or upLaTeX with the `uplatex` option, the `uj*`
  classes and `jlreq` use upLaTeX, and the `ltj*` classes or `luatexja` use
  LuaLaTeX. The `ctex` classes and package and `xeCJK` use XeLaTeX. For Korean,
  `luatexko` uses LuaLaTeX, while `xetexko` and the Hangul and Hanja font
  commands such as `\setmainhangulfont` use XeLaTeX. `kotex` alone stays on
  pdfLaTeX. fontspec / polyglossia / unicode-math / `\setmainfont` force
  XeLaTeX. If the main file doesn't settle it, a `latexmkrc` or `.latexmkrc` in
  the document's folder or the project root can: Oleafly reads `$pdf_mode`,
  `$latex` and `$pdflatex` as text and never runs the file. After that it
  follows the preamble into `\input` files and local classes and packages, two
  levels deep, and leaves alone any file that branches on the engine. Everything
  else uses pdfLaTeX. The rules live in `oleafly-core` (`project_tex_flavor`), so
  `oleaflyc` picks the same compiler. A pinned compiler wins over all of this.
  When the project's `latexmkrc` or `% !TEX program` line asks for another
  one, a failed compile says so.
- upLaTeX and pLaTeX run through latexmk's DVI route (`-pdfdvi`) with
  `dvipdfmx`, `upbibtex` or `pbibtex`, and `upmendex` or `mendex`. These
  settings live in Oleafly's own rc file (see below). If the compiler or
  `dvipdfmx` is missing next to latexmk, the compile stops. When
  Oleafly can write to that distribution, as with managed TinyTeX or a TeX Live
  whose `tlpkg` folder is writable, the failed compile offers
  **Install Japanese support (about 450 MB)**. That installs
  `collection-langjapanese`, plus `upmendex` for upLaTeX, and compiles again.
  Elsewhere the error is `tex.japanese_compiler_missing_command`, which names
  the install command for that distribution, or
  `tex.japanese_compiler_missing` when Oleafly doesn't know one.
- Before each latexmk run, Oleafly writes its own rc file into the build
  folder and loads it with `-r`: `.oleafly-latexmkrc`, or
  `.oleafly-uplatex-latexmkrc` and `.oleafly-platex-latexmkrc`, which add the
  DVI settings above. A file's name decides its content, so two builds sharing
  a folder never rewrite each other's settings. The rules come from
  `crates/oleafly-core/resources/latexmk/oleafly.latexmkrc`. No Perl goes on
  the command line. On Windows, TeX Live's `latexmk.exe` passes its command
  line to Perl as raw text. When `TEXLIVE_WINDOWS_TRY_EXTERNAL_PERL` is 1,
  which install-tl sets if it finds a Perl at install time (TinyTeX's portable
  install doesn't), runscript runs the first `perl.exe` on PATH. An MSYS or
  Cygwin Perl, such as the one in Git for Windows, turns `\\` into `\` there,
  which broke every compile (#452). TeX Live's own Perl keeps the pair. The
  `latexmk-windows` CI job builds real documents under both. The rules build the `makeindex` route of `glossaries`,
  including `order=letter`, `nomencl` lists, and `glossaries-extra` record
  glossaries with `bib2gls`. bib2gls runs for the resources
  `\GlsXtrLoadResources` writes, which are named after the job, and runs again
  when a chapter's `\gls` use changes. bib2gls 3.9 and older refuse a folder
  whose name starts with a dot, and releases before 3.5 don't know
  `--log-encoding`. When one stops for either reason, the rule runs it again in
  a temporary folder and copies the glossary back. That folder gets one `.aux`
  file with the chapters merged in, because 3.9 can't find a chapter's own file
  when it is given an output folder. `openout_any` stays `p`, so a document
  can't make bib2gls write outside the project. Glossaries and nomenclature use the flavor's
  indexer, so upLaTeX gets `upmendex`. `xindy` and lists added with
  `\newglossary` are not built, and the compile warns when one is missing from
  the PDF. If bib2gls can't start Java, the error says so.
- On Windows, an argument Oleafly passes to a compiler or converter, other than
  a `.bat` or `.cmd` script, goes out in double quotes when it has `'`, `[`,
  `]`, `{`, `}`, `*` or `?` and no space. A Perl that parses its command line the
  MSYS way would otherwise read `'` as a quote and `[...]` as a pattern.
- When latexmk stops before LaTeX starts, the error card shows latexmk's own
  message (`tex.latexmk_stopped`), and the `runscript.tlu` line that TeX Live
  adds on Windows is left out.
- Oleafly pins its managed TinyTeX to a monthly release, but tlmgr talks to the
  live repository. Once the repository's infrastructure moves on, tlmgr refuses
  every install until it updates itself, and on Windows it can still exit with
  code 0. Oleafly looks for that message in tlmgr's output, runs `tlmgr update
  --self` for the TinyTeX it manages, and repeats the install once. A system TeX
  Live or a TinyTeX you installed yourself is yours to update, so there the
  error names the command to run.
- The TeX Live that Debian, Ubuntu and Fedora package is managed with `apt` or
  `dnf`, so Oleafly doesn't add packages to it. It spots that `tlmgr` by reading
  the script. Settings says which manager to use, and a missing package gets a
  notice with an `apt-file` or `dnf` hint, plus a TinyTeX offer when the TeX is
  incomplete. Once `tlmgr init-usertree` has given Debian or Ubuntu a package
  database in `~/texmf`, Oleafly uses `tlmgr` in user mode there.
- Arbitrary TeX shell commands are blocked by default. A user can explicitly
  allow them for one trusted project on one computer. The setting is never
  inferred from source, imported, exported, committed to Git, or stored in
  `project.json`. The local grant is bound to the project directory's
  filesystem identity, so copies and recreated project IDs require fresh
  consent. Leaving `latexmk` or deleting the project revokes it.
- Without that consent, system TeX runs with restricted shell escape
  (`-shell-restricted`), not with shell escape switched off entirely. TeX Live
  then permits only the programs on its own allow list in `texmf.cnf`, such as
  `repstopdf`, `extractbb`, `kpsewhich`, and `makeindex`. That is what lets an
  ordinary imported project with EPS figures build on pdfLaTeX, because
  `epstopdf` can convert them during the run. MiKTeX stays at
  `-no-shell-escape`, so EPS figures don't convert during a MiKTeX run. Every
  run without consent also sets `MIKTEX_MIKTEX_CORE_ALLOWEDSHELLCOMMANDS` to
  MiKTeX's default allow list minus `findtexmf`, which covers a MiKTeX install
  Oleafly doesn't recognize.
- System TeX is not a filesystem sandbox and may read files available to the
  user's account even while shell commands are blocked. A project runs system
  TeX only when someone chose it: the default compile engine in Settings >
  Engines, or the project's own engine choice. An opened folder stays on
  bundled Tectonic until it is trusted.
- Project, user, and system `.latexmkrc` files are disabled because they are
  executable Perl. The only rc file latexmk reads is the one Oleafly writes
  into the build folder before every run. It replaces a file or a link at that
  path. When local consent is enabled, Oleafly passes
  `-shell-escape` directly and supervises the resulting process tree. This can
  execute programs with the user's permissions and should be enabled only for
  fully trusted project files.
- PythonTeX uses an Oleafly-owned three-stage flow (latexmk, the active TeX
  distribution's `pythontex` helper, then latexmk) with bounded output,
  timeout, and cancellation. Unix uses an isolated process group. Windows
  creates the child suspended, assigns it to a kill-on-close Job Object, and
  resumes it only after containment succeeds. It is available only with the
  same explicit local consent.
- latexmk runs the *real* main document with `-jobname=_oleafly_entry`, so all
  artifact paths (PDF, log, SyncTeX) match the Tectonic layout and the preview,
  log pane, and SyncTeX work unchanged.
- TinyTeX can be installed on demand (Settings → Engines → Manage TeX
  distributions, or the engine-picker modal). The installer checks free disk
  space first, reports phased progress (download / unpack / packages), resumes
  interrupted downloads across launches, and intercepts app quit while
  running. A download can be cancelled. It tries the pinned GitHub asset, then
  Oleafly's mirror, and a source that stalls for 60 seconds counts as failed. On
  Linux, TinyTeX runs on the system Perl, so the installer checks for Perl and
  the modules TinyTeX loads before it downloads anything, and a partial Perl
  gets a message to install the full `perl` package. Settings shows **Update**
  when the managed TinyTeX doesn't match the release this version of Oleafly
  pins. Before extraction the installer verifies the pinned archive byte length
  and SHA-256, then validates the exact reviewed member count, expanded size,
  member type and path manifest, duplicate-path policy, and confined symlink
  topology for the current platform. No member is written before that
  preflight succeeds.
- Package lookups ask the local TeX Live database first and only fall back to
  the remote repository when the local answer is empty. A local release older
  than the remote one makes `tlmgr` refuse a remote query or an install
  outright. Oleafly then repeats the operation against that release's final
  snapshot in the TeX Live historic archive (`<year>/tlnet-final`). If that
  fails too, the error names both years instead of showing an empty result, and
  on managed TinyTeX it points to the update in Settings.
- A remote lookup that fails, or answers with something that is not JSON, is
  reported as a repository failure. It is never reported as a package TeX Live
  does not carry: that wording sends people back to their template for a file
  the mirror never answered about.
- When the system TeX tree is read only, an install retries in the personal
  tree. Its location comes from the active distribution
  (`kpsewhich --var-value=TEXMFHOME`), which answers `~/Library/texmf` on
  MacTeX and `~/texmf` on plain TeX Live, so the path is never guessed. If that
  tree has no package database yet, `tlmgr init-usertree` creates one first, and
  a failure there is reported as its own error. The result says where the
  packages landed.
- Settings reads both databases. The system list and
  `tlmgr --usermode list --only-installed` are merged, each row says which tree
  holds the package, and a removal goes to the tree the package came from.
- A package operation holds the compile locks while it runs, so the whole flow
  (search, tree setup, install, re-read) is capped at 15 minutes. Past that it
  is stopped and the error says so, instead of chaining per-command timeouts
  into most of an hour.
- On Windows, TeX Live installs `tlmgr` as `tlmgr.bat`, which `CreateProcessW`
  cannot start, so those calls go through `cmd.exe /D /V:OFF /C` with the path
  and every argument quoted. `/D` skips any AutoRun command and `/V:OFF` turns
  off delayed expansion, so an ambient shell setting cannot change what runs.

### Build recipes

A recipe is another way to build the same project, saved in `project.json` under
`latex_build`. Choose one under **Build recipe (this project)** in the compile
menu, and add or change them with **Edit build recipes**.

- **TeX code to run first** runs before the document, so `\def\draft{}` can switch
  one file between a draft and a final version. It works with Tectonic and with
  system TeX.
- **Use the project's latexmkrc** reads `latexmkrc` or `.latexmkrc` after
  Oleafly's own settings, and **Extra latexmk arguments** are added to the call.
- **My own steps** replaces latexmk with your commands, one on each line. They
  can use `%DOC%`, `%DOC_EXT%`, `%DOCFILE%`, `%DIR%`, `%PROJECT%` and `%OUTDIR%`, as
  in LaTeX Workshop. A line that starts with `-` may fail. Oleafly takes the PDF from
  `%OUTDIR%`, from beside the main document, or from the path you give, together
  with its SyncTeX file. [Compiler options](#compiler-options) don't apply to
  these commands, so write the options you want in the steps.

Everything except the TeX code runs programs, so it needs a system TeX compiler
and **Allow external commands**. That permission belongs to this computer and is
never read from `project.json`. The command-line build applies only the TeX code
and says so.

### Compiler options

Settings > Engines > LaTeX > Compiler options has a line for each compiler:
Tectonic, pdfLaTeX, XeLaTeX, LuaLaTeX, upLaTeX, pLaTeX and latexmk. The options
apply to every project on this computer and to `oleafly build`. They are saved
under `compiler_options` in `config.json`, are part of the settings file, and
stay out of cloud sync because each computer has its own TeX. For options in one
project, use a build recipe.

- A line takes options as you would type them in a terminal. A whole command
  copied from another editor works too, because the program name and the file
  are left out.
- Each option is checked while you type, against the compiler and the TeX
  distribution in use. Options that Oleafly sets itself (`-synctex=1`,
  `-interaction`, `-outdir`, `-jobname`) and options that can run programs
  (`-shell-escape`, `-e`, `-r`, `-lua`) are not passed, and the line says why.
  Shell escape stays behind **Allow external commands**. An option Oleafly
  doesn't know is passed as typed. If the compiler refuses it, the error names
  the option. Tectonic's `-Z deterministic-mode` is passed, but it leaves the
  file names out of the SyncTeX data, so clicks can't jump between the source and
  the PDF.
- **Command for** shows the full command with your options highlighted.
- A document compiles through latexmk, so latexmk gets a compiler's options as
  `-latexoption=`. Values are limited to characters that no shell reads in a
  special way.
- Changing an option rebuilds the document once with `-gg`.
- PhiTeX can't take these options. A document whose compiler has some uses the
  TeX distribution instead.

The lists and the check are in `crates/oleafly-core/src/compiler_options.rs`,
which the app and `oleaflyc` share.

### Errors and partial PDFs

**Try to compile despite errors**, in Settings > Engines > LaTeX, is on unless
you turn it off. The compile menu can set it for one project on this computer.

- On: the compiler goes past errors and usually still makes a PDF. The preview
  shows it with a **Partial PDF** label that opens the log, even when the project
  never compiled before. The compile still counts as failed, so the Logs tab
  keeps its errors, and checkpoints, the shared PDF and PDF sync keep the last
  good one. SyncTeX works with the sources of the partial PDF.
- Off: the compiler stops at the first error. When that leaves nothing to show,
  the preview offers **Compile despite errors**, which does it once. The same
  button is there when **Check syntax before compile** stops a document.
- `oleafly build` never leaves a partial PDF. `--halt-on-error` stops it at the
  first error.

### Bibliography program

`% !BIB program = bibtex8` near the top of the main document makes latexmk run
`bibtex8`, `bibtexu`, `pbibtex` or `upbibtex` in place of BibTeX. latexmk already
picks between BibTeX and Biber from the document, so those two names change
nothing. When the program isn't installed, the build stops and names it.

### R and Julia documents

A `.Rnw` file is LaTeX with R code in `<<chunks>>=` that knitr runs, and a `.jnw`
file is the same with Julia and Weave.jl. Either can be the main document, with
Tectonic or with system TeX.

- With code off, which is the default, the document builds without running
  anything. Chunks show their code, a result such as `\Sexpr{...}` shows as `??`, and a
  banner offers to allow code. It is the same permission that Quarto documents and
  external commands use, kept on this computer.
- With code on, Oleafly runs `Rscript` or `julia` first and compiles what it wrote.
  The woven `.tex` file, figures and knitr's cache go to `woven` in the build folder,
  so the project stays clean. A document with `\SweaveOpts` is converted for knitr on
  the way.
- Errors point at the `.Rnw` file: a chunk that stops, a missing R package by name,
  and LaTeX errors on the line they come from. SyncTeX is moved back to the source
  the same way, by comparing the two files line by line (`weave.rs` in
  `oleafly-core`), so jumps work in both directions.
- In the editor, chunks are colored as code, and spelling, the syntax check, math
  previews and the outline skip them. Visual view and formatting aren't available
  for these files, and `oleafly build` doesn't build them yet.
- R needs the knitr package. Julia needs Weave.jl.

## Why `project.json` matters

`project.json` is the project's **portable contract**, and it is the reason two
people opening the same Oleafly project see the same output:

- `engine` pins how the project compiles (`xetex` = bundled Tectonic,
  `latexmk` = system TeX). A coauthor who clones the project compiles with the
  same engine automatically. The choice never lives only in one person's
  app settings. The Settings default is written into each project when it is
  created: a blank project, a template, an import (ZIP, folder, arXiv or
  GitHub), a converted document or a research project. An opened folder with
  no engine of its own follows the default once it is trusted. An imported
  project that pins pdfLaTeX, XeLaTeX, LuaLaTeX, upLaTeX or pLaTeX keeps that compiler when it
  lands on latexmk.
- `tex` (written when a project switches to latexmk or is created on it) records the TeX
  distribution and the `tlmgr` package versions present when the pin was made
  and fills the `package-lock.json` role. On open, coauthors are prompted to install
  missing pinned packages, and a distribution mismatch (e.g. pinned
  "TeX Live 2025", local "MacTeX 2024") gets a heads-up that rendering may
  differ.
- `typst` (Typst projects) pins the Typst version and stores its build
  settings: vendored packages, font folders, inputs, variants, and
  reproducible builds. See `docs/typst-toolchain.md`.
- Permission to execute TeX shell commands is intentionally *not* part of this
  portable contract. Each computer requires a separate, explicit trust decision.
- `main_doc`, `name`, `color`, and export history ride along too.

It lives at the project **root** (not under `.oleafly/`) precisely so that git
and ZIP export carry it: the app-internal `.oleafly/` directory is gitignored
and skipped by exports by design. Do not move engine or pin data into
`.oleafly/` because coauthors would silently stop receiving it.

Every successful compile also writes a small provenance record to
`.oleafly/builds/` (engine, distribution, lockfile hash, and output fingerprint,
local-only, pruned to the last 20) so "my coauthor's bibliography looks
different" is a diagnosable question. Compare the two machines' latest build
records.
- **Supervised PATH:** every supervised compile child (LaTeX, Typst, Markdown
  tooling that goes through the same helper) gets TeX-related directories and the
  sidecar directory prepended to `PATH`. Non-LaTeX engines simply ignore unused
  entries. Directories are only added when they exist on disk.
- **Time limits:** a compile gets 5 minutes, Markdown to PDF gets 15, and Quarto
  and Calepin get an hour. With code off, Calepin's stored results go through
  plain Typst and get 5 minutes. Each download line from Tectonic starts the
  count again, up to 30 minutes in all, or the limit itself when that is longer.
- **Linux aarch64:** upstream has no Biber 2.17 binary, so
  `scripts/biber/build-linux.sh` builds the one Oleafly ships.

## Typst

- Compiles with the Typst version the project pins, or with the default
  version from Settings → Engines → Typst. Oleafly ships one Typst and can
  download 0.11 to 0.15, each checked against a pinned checksum. See
  `docs/typst-toolchain.md`.
- Supports `.typ` source and direct PDF output.
- With Auto compile on, one `typst watch` process stays running and the
  preview refreshes as you type.
- Source and PDF sync goes through Tinymist and needs Typst 0.13 or newer.
  Offline mode works when packages are already cached or vendored into
  `typst-packages/`. Isolated compilation is not supported, so the figure tools
  render CeTZ or fletcher as Typst snippets.
- Typst-specific UI behavior is driven by the descriptor, not extensions.
- One-shot compiles receive the same supervised `PATH` prepending as LaTeX
  (see above). The `typst watch` process that Auto compile keeps running does
  not. Typst does not use Biber or TeX Live bins either way.

## Markdown

- Uses Pandoc with the bundled Tectonic executable as its PDF engine.
- Supports `.md` and `.markdown` projects, structural indexing, citations,
  and conversion exports declared by the descriptor.
- Does not claim SyncTeX, offline compilation, or isolated figure support.
- Packaged builds include Pandoc. The app records a clear prerequisite state,
  and Settings can repair a missing development copy.

## Quarto

- Compiles `.qmd` and `.Rmd` documents with Quarto 1.10.19 or the Quarto on
  your computer. Oleafly looks for `quarto` on `PATH` and in the usual install
  folders first, then for the copy it downloaded.
- The minimum is Quarto 1.5. An older copy on your computer gives way to
  Oleafly's download. With no download, the compile stops and offers one, while
  a document in a `_quarto.yml` project keeps using the older Quarto.
- Settings > Engines > Quarto can download Quarto into
  `~/.oleafly/toolchains/quarto/1.10.19` after you click the download button.
  The download exists for Macs (Apple silicon and Intel), Linux on x86-64 and
  ARM, and 64-bit Windows. On other computers, install Quarto yourself. The archive is
  checked against a pinned size and SHA-256 before anything is unpacked, and
  only links that stay inside the install are accepted.
- The first format the document declares that Oleafly can show decides the
  output: `pdf`, `typst` and `beamer` give a PDF in the build folder, and
  `html`, `revealjs` and `dashboard` give an HTML page that opens in the
  browser. An extension format counts by the last part of its name, so
  `acm-pdf` gives a PDF. Other formats, such as `docx`, are skipped. `.Rmd`
  files that only name an R Markdown `output:` map to the matching Quarto
  format. A `_quarto.yml` or `_metadata.yml` between the document and the
  project root is read when the document declares nothing. With no format
  Oleafly can show, the document builds HTML.
- Quarto runs R through knitr and Python or Julia through Jupyter with your own
  installs. Oleafly passes the R and Python it found as `QUARTO_R` and
  `QUARTO_PYTHON` unless you set them yourself, and on macOS and Linux it does
  the same for Julia with `QUARTO_JULIA`. With code on, a project `.venv`,
  `venv` or `env` that has Jupyter supplies the Python, and an `_environment`
  file in the project root that names `QUARTO_PYTHON` wins over both. If
  `{julia}` chunks never started, the compile warns.
- A PDF format that needs LaTeX, with no TeX installed, shows the TinyTeX offer
  without the Tectonic button. Switching the document to `format: typst` needs
  no TeX install. Adding `pdf-engine: tectonic` doesn't either, but it works
  only once code is allowed for the project.
- Code is off until you allow it for the project. The consent is the one
  latexmk uses for shell escape: per project and per computer. With code off,
  Quarto renders with `--no-execute`. R starts without the project's
  `.Rprofile` and `.Renviron`, and Python does not import from the current
  folder. Filters, shortcodes, `_extensions`, pre and post render scripts and
  inline R code still run code under `--no-execute`, so a project that has any
  of them does not compile until you allow code. With code off and no R
  installed, a `.qmd` with front matter falls back to a plain preview through
  Quarto's `markdown` engine, unless the front matter has a `knitr:` key. A
  `.Rmd` still needs R.
- Quarto writes a working file named after the document beside it: `.tex` for
  PDF and Beamer, `.typ` for Typst. If a file with that name is already there
  and Quarto didn't write it, the compile stops and names the file, unless the
  document sets `keep-tex` or `keep-typ`. A `.pdf`, `.log` or other output file
  with the same name is set aside during the run and put back afterwards.
- Quarto refuses `--output-dir` for a file it doesn't treat as a project input:
  a name starting with `_`, a file left out of `project: render`, or anything in
  a `_quarto.yml` project under the Oleafly library, because Quarto skips paths
  inside dot folders such as `~/.oleafly`. Oleafly then renders the file as a
  plain document and moves the output into the build folder, so a book or
  website in the library produces only that one document.
- Errors and warnings from Quarto, the YAML validator, knitr (with the chunk's
  file and first line), Jupyter (with the exception and the cell's code) and
  the LaTeX step appear in the log pane.
- DOCX and HTML exports run Quarto again into a temporary folder. HTML exports
  embed their resources so the file stands alone.

## Calepin

- Compiles Typst documents that import `/.calepin/calepin.typ` with Calepin
  0.0.61 or the Calepin on your computer. Oleafly looks in `PATH`,
  `~/.cargo/bin` and `~/.local/bin` first, and downloads Calepin the same way
  as Quarto, for the same computers, into
  `~/.oleafly/toolchains/calepin/0.0.61`.
- Calepin needs Typst 0.15 or newer. Oleafly passes its bundled Typst with
  `--set executables.typst=...` and the R it found with
  `--set executables.rscript=...`, and sets `CALEPIN_PYTHON` unless the
  project has its own `.venv`.
- Calepin has no mode that skips code. With code off, Oleafly renders the
  results Calepin stored in `.calepin/` with plain Typst, which runs nothing,
  and the log says so. With nothing stored the compile stops and offers to
  allow code.
- A chunk whose language is missing renders as a short note and the document
  still builds. Typst diagnostics keep their file and line. Calepin's own
  errors and warnings, such as a failed chunk, appear without a line.
- The command line `oleaflyc` does not build Quarto or Calepin projects yet and
  says so.

## Sidecar and supply-chain policy

- Tectonic, Biber, Pandoc, Typst, TexLab, Tinymist, Quarto, and Calepin
  versions are pinned by manifests or release metadata.
- Fetch scripts and runtime installers verify SHA-256 before extraction and
  reject unexpected archive members. TinyTeX pins a canonical manifest naming
  the upstream assets it accepts: Windows x64, a universal macOS archive,
  Linux x64, and Linux ARM64. Those names describe TinyTeX's own downloads,
  not Oleafly's build targets. Oleafly releases macOS for Apple Silicon and
  Intel, alongside Windows x64, Linux x64, and Linux ARM64.
- Language servers are not Tauri external binaries. Tinymist ships inside the
  app as a pinned archive, and the app checks it before installing it into
  app data. TexLab downloads only after the user agrees, and the prompt shows
  its license.

## Engineering anchors

- `src-tauri/src/document_engine.rs`: descriptors and dispatch.
- `crates/oleafly-core/src/tex_distro.rs`, `tex_flavor.rs`, `detect.rs` and
  `compile_limit.rs`: TeX detection, setup errors, the Auto compiler rules and
  compile time limits.
- `src-tauri/src/document_engine/quarto.rs` and `calepin.rs`: the two code
  engines, their trust rules and log parsers.
- `src-tauri/src/notebook_toolchain.rs` and
  `src-tauri/resources/notebook-toolchains.json`: Quarto and Calepin
  detection, pinned downloads, and the R, Python and Julia check.
- `src-tauri/src/notebook_toolchain/runtimes.rs`: the pinned R and Python
  installers, R and Python package installs, and the Python environment
  Quarto uses.
- `src-tauri/src/latex_engine.rs`: optional tagged LaTeX path.
- `scripts/fetch-tectonic.sh`, `scripts/fetch-typst.sh`, and
  `scripts/fetch-language-servers.mjs`: pinned acquisition.
- `docs/document-engines.md`: capability matrix and extension policy.
- `docs/language-server-toolchain.md`: language-server distribution policy.
