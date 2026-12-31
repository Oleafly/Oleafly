import { readFile, readdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  assertNoProductionDevHookTokens,
  assertNoTauriStyleNonceTriggers,
} from "./production-hook-audit.mjs";
import { measurePdfjsAssets, pdfjsAssetFailures, pdfjsAssetSummary } from "./pdfjs-asset-budget.mjs";

const root = new URL("../dist/assets/", import.meta.url);
const names = await readdir(root);
const assets = await Promise.all(
  names.map(async (name) => ({
    name,
    bytes: (await stat(fileURLToPath(new URL(name, root)))).size,
  })),
);

const limits = {
  // Calibrated from the current production graph with narrow regression
  // headroom. These are emitted (uncompressed) desktop assets, not transfer
  // sizes; lowering them requires deliberate dependency/code splitting.
  // Recalibrated for 0.2.8: the AI provider revamp (provider logos, key
  // validation, personas) grew the main chunk past the pre-revamp gate.
  // Current production graph measures 3.93 MB after the language-service and
  // proofreading surfaces shipped together. Keep the ceiling at 4 MB so a
  // small dependency fluctuation fails loudly without blocking the validated
  // build on an insignificant few-kilobyte delta.
  // Splitting the panels out of the entry chunk was reverted: it bought 5 ms
  // of parse time on a desktop app that loads from local disk, and cost a
  // suspense delay that broke e2e specs asserting a panel appears within five
  // seconds. The editor math subpath split stayed, so the entry is 3.45 MB
  // rather than the 3.96 MB it was before that.
  // +420 KB for the interface localization runtime and the English catalogs,
  // which stay in the entry so every key has its fallback before first paint.
  // The merged entry measures 3.80 MB; keep about 100 KB of build-tool drift.
  // +180 KB for the Emacs keybinding mode, the remappable editor keymap, the
  // BibTeX completion and linter, the dictionary catalog picker and the figure
  // dialog: the entry measures 3.98 MB. The visual editor package stays out
  // of the entry through the insertion registry the lazy editor fills in.
  // +50 KB for the live collaboration hooks that load at startup even while
  // collaboration is off: the collaboration command wrappers in
  // src/lib/tauri.ts, the switch sync, link intake, the editor's document
  // sessions and the collaboration slots. The entry measures 4.81 MB, and
  // 4.82 MB after the collaboration review fixes. Moving
  // the wrappers into a module that only src/features/collab imports would
  // take most of it back out.
  // +100 KB for 0.4.8's startup surfaces: the shared chat composer (drafts,
  // attachments, effort, the usage meter and the resize handle), Git hosting
  // accounts, the Preflight context, the terminal key map and the Tools model
  // choice, about 105 KB of new modules before minification. The entry
  // measures 4.93 MB.
  // +40 KB for main's links between project files and SyncTeX accuracy
  // (about 21 KB of it lands in the entry with the source editor) on top of
  // 0.4.8's audit fixes: the entry measures 4,969,172 bytes on macOS.
  // +1 KB for the research tasks switch at startup (the rail entry's
  // condition, the rail's re-render on it, the capped small-button radius):
  // the entry measures 4,990,252 bytes, 252 over the old ceiling.
  // +10 KB in #338 for the 70 English strings of the coded agent errors
  // (English catalogs stay in the entry so every key has its fallback before
  // first paint) and the DeepSeek reasoning and agent start changes: the
  // entry measured 5,002,640 bytes.
  // -305 KB after 0.4.8: KaTeX loads with the first formula preview and pdf.js
  // with the first page picture, and the compile store stopped importing the
  // editor and command modules dynamically (each such import of a module
  // already in the entry kept every one of its exports). The entry measures
  // 4,689,999 bytes; the ceiling stays where it is as headroom.
  // -51 KB more: the built-in assistant toolsets register from their own
  // chunk, and the chat's approval helpers come from
  // @oleafly/ai-tools/approval-risk rather than the package index (a value
  // import of an index keeps every module it re-exports in the entry). The
  // entry measures 4,638,573 bytes before #338 and 4,646,817 bytes with it.
  // About 10 KB of that headroom goes to the editor's right-click menu (Cut,
  // Copy, Paste and Select all through the clipboard plugin, the submenus),
  // the Ask AI popup's own request, Markdown's /table and /equation, and the
  // GitLab, Codeberg, Gitea and Forgejo logos the remote menu shows (4.2 KB of
  // it). The Dropbox and Google Drive logos moved to the Cloud tab and left the
  // entry. The entry measures 4,657,262 bytes with them.
  // +75 KB for the gaps closed against other LaTeX editors: math keys, project
  // macros, section moves, bookmarks, tables, LanguageTool, their palette
  // commands and 15 KB of English strings. Their dialogs load on first use. A
  // Windows build measures 5,227,730 bytes.
  // +8 KB for the listener that gives snippets their own shortcuts, and its
  // strings. Main measures 5,232,236 bytes, already over the old limit, and
  // 5,238,213 with them.
  // +18 KB for live pages: the Manual, Auto and Live choices, where Live works,
  // its settings and command, and 3 KB of English strings. The engines, the
  // Typst renderers and the pages load on first use. A Windows build measures
  // 5,266,201 bytes.
  // +5 KB: main measures 5,278,277 bytes since the feature observers of the
  // usage counts landed, already over the old limit. The YouTube card in Help
  // and About adds 744 bytes.
  // +80 KB for workspaces and folders on the home screen, which is the first
  // screen: the folder tiles, drag and drop, the workspace switcher, the
  // arrangement's store, their palette commands, the way back from a project
  // and 8 KB of English strings. The Move to dialog loads on first use, and the
  // export dialog once the first screen is up. Main measures 5,279,021 bytes,
  // and 5,358,749 with them.
  // +5 KB for the assistant's changes as suggestions and a section's
  // annotations in one prompt. Main measures 5,367,304 bytes, and 5,370,056 with
  // them. It is spread over the live editing, review and prompt code that is
  // already here. The annotations panel and the Suggesting menu load on first
  // use.
  // +10 KB, on top of 5,375,000, for compiler options, the default for compile
  // errors and partial PDFs: about 5 KB of English strings, and the compile
  // state behind the preview's label and buttons. The options themselves load
  // with Settings. The entry measures 5,382,233 bytes with them.
  // +27 KB, on top of 5,385,000, for folding and coloring BibTeX in LaTeX
  // files, bibliographies kept in the document, the opened texts that
  // changed-line marks compare with, and one way to write to an open file. The
  // editor's five visual aids load when one of them is on. The script was
  // 5,382,233 bytes before this and is 5,411,194 after.
  largestJavaScript: 5_412_000,
  entryJavaScript: 5_412_000,
  // The selectable preview lazily loads pdf.js' official viewer helpers for
  // link actions and tagged-PDF structure. Keep narrow headroom above that
  // independently emitted 180 KB chunk without relaxing the startup gate.
  // The PDF viewer emits two independently validated worker builds and the
  // editor intelligence chunks are now shipped as first-class features. Keep
  // the gate within a narrow desktop envelope while allowing those
  // production-only chunks to coexist without brittle filename-specific cuts.
  // The margin also avoids a false regression when deterministic minifier
  // output shifts by a few hundred bytes across supported Node builds.
  // +200 KB for the project-intelligence worker's own lazy unified-latex
  // parser chunk (workers cannot share main-thread chunks; the AST glossary
  // pass needs the parser inside the worker).
  // +10 KB headroom for the Windows window-controls feature.
  // +10 KB headroom for the Experimentation settings and omnibar commands.
  // +50 KB for document-citation (paragraph scan, debate ranker, Review
  // panel, Google Scholar parser): combined graph measures 9.25 MB.
  // +40 KB for the Overleaf import and latexmk engine surfaces (engine
  // picker modal, TinyTeX install guards, import taxonomy and classifier,
  // Library import entry points): combined graph measures 9.27 MB.
  //
  // +2.35 MB for the equation image export and spreadsheet table import:
  // the MathJax tex-to-SVG graph (~1.86 MB, split into small pieces) and the
  // SheetJS reader (~0.49 MB). Both load on first use only (an equation
  // export or a CSV/XLSX import); neither enters the entry chunk, and the
  // measured entry (3.24 MB) stays under the startup gates below.
  //
  // +3.6 MB for the chat markdown/math/mermaid rendering feature, taking the
  // whole-graph total to ~12.86 MB. This is entirely lazy weight, not startup
  // weight: the mermaid ecosystem dominates it (mermaid.core ~0.6 MB, ~30
  // per-diagram-type chunks ~0.9 MB, the cynefin diagram ~0.68 MB, and
  // cytoscape ~0.43 MB — together ~2.6 MB) and each piece is dynamically
  // imported only when a chat actually renders that diagram type; katex
  // (~0.26 MB) and the markdown renderer with syntax highlighting (~0.19 MB)
  // make up most of the rest. None of it enters the entry chunk, so the
  // startup gates below (largestJavaScript / entryJavaScript, still 3.55 MB)
  // are unchanged and remain the real regression guard. This ceiling counts
  // every emitted asset, eager or lazy, so it is deliberately accepted at
  // 12.9 MB for the on-demand rendering graph; reducing it further means
  // trimming the mermaid diagram set, not the startup path.
  // +100 KB for the browser window chrome, terminal tabs, plan-first mode
  // and the split diff resizer: combined graph measures 12.92 MB.
  // Raised to 14 MB after the Markdown project editing and terminal prompt
  // work on main (13.14 MB there) plus the skills settings tab, catalog,
  // sharing card and slash invocation: combined graph measures 13.17 MB.
  // The citation workspace adds Citation.js, citeproc, and five CSL styles in
  // an on-demand chunk. Localization adds the runtime and the English
  // catalogs to the entry; every other interface language is its own lazy
  // locale-<tag> chunk, counted separately below because at most one of them
  // ever loads. Keep the combined graph below this ceiling.
  // +33 KB for the writer feedback fixes: home paths shown as ~ (in the
  // entry), Settings search (11 KB in the lazy SettingsModal chunk) and folded
  // release notes (4 KB lazy). The screenshot blur that came with them is gone
  // again, and Explorer Git badges and skill search took its room. The
  // combined graph measures 18.62 MB on macOS and Linux and about 18.64 MB on
  // Windows.
  // +340 KB for live collaboration, most of it in chunks that load only once
  // collaboration is turned on: the combined graph measures 20.25 MB.
  // +40 KB for the review fixes to collaboration: the Add server dialog, the
  // join progress and connection test, the admin console and Collaboration
  // settings, about 5 KB of it in the entry. The combined graph measures
  // 20.29 MB.
  // +11 KB for the second round of those fixes in the window: input method
  // composition and confirmed text in shared files, the project size and
  // failed sync notices, and marks for people who left a server. The
  // combined graph measures 20.30 MB on macOS and Linux. A Windows checkout
  // gives the bundled CSL styles CRLF line endings, which adds 13,040 bytes
  // there (CI measured 20,242,679 and 20,255,719 bytes for one tree), so the
  // limit leaves room for the Windows build too.
  // +70 KB for Dropbox cloud sync: the cloud store, the Cloud sync settings
  // tab, the sync keeper that follows saves and Dropbox changes, transfer
  // progress and conflict notices. All of it loads with Settings or once
  // cloud sync is on, except about 0.5 KB in the entry. Together with live
  // collaboration the combined graph measures 20.37 MB on macOS and Linux
  // and about 20.39 MB on Windows.
  // +20 KB for the 0.4.7 beta feedback: the admin console's activity charts
  // and storage bar (chart pieces now shared with the usage report, loaded
  // with the console), the tools gallery picture headers (the pictures are
  // in public/ and not counted here), and the server card and Email page
  // changes. About 1.3 KB of it is English strings in the entry. CI measured
  // 20,405,179 bytes on both Linux and Windows for one tree.
  // +10 KB for links between project files: the clicked occurrence of a
  // repeated word in PDF to source, link completion for Markdown, Typst and
  // LaTeX, links dropped from the Files panel, and readable relative link
  // destinations in Visual mode. About 8.3 KB of it is in the entry with the
  // source editor. The combined graph measures 20,425,758 bytes on macOS,
  // against 20,412,156 bytes on CI for its base.
  // +10 KB for SyncTeX accuracy in both directions: the PDF-to-source word
  // search across nearby lines, accents typed as TeX macros, finding the
  // cursor's word among a source line's typeset lines, and rotated pages.
  // The graph measures 20,433,376 bytes on macOS, 7.6 KB above the line before.
  // Links that open project files in Visual mode, word-level Typst sync and
  // the cloud sync fixes bring it to 20,439,121 bytes. The DOMPurify 3.4.17
  // and markdown-it 14.3.3 security updates then take it to 20,414,055.
  // +500 KB for 0.4.8: CLI agent conversations, history and controls, research
  // tasks and their runs, Desktop apps, Git hosting, the terminal settings and
  // the entry growth above. The combined graph measures 20.91 MB.
  // With both, the combined graph measures 20,950,195 bytes on macOS.
  // +20 KB for the 0.4.8-rc fixes: 21,001,072 bytes on macOS, of which
  // following file links on Cmd+click in the source editor is 586 bytes.
  // -307 KB with the entry trim above: mermaid uses the app's KaTeX 0.18
  // instead of bundling 0.16 (260 KB). The combined graph measures 20,696,691
  // bytes on macOS.
  // +5 KB for the toolset chunk's import and export lists: 20,702,030 bytes
  // on macOS.
  // The headroom also covers Google Drive and S3-compatible cloud sync (the
  // provider cards, the S3 form, the provider choice in the Cloud tab), the
  // storage bar in Settings and the entry growth above: 20,738,409 bytes on
  // macOS.
  // +60 KB for the brand logos of the common custom AI providers, Brave Search,
  // Tavily and Mathpix in Settings: 21,044,294 bytes on macOS and Linux.
  // +30 KB for LaTeX compilation units (#389), which ship twice because the
  // editor and the project-intelligence worker both run them: 21,092,330 bytes
  // on macOS.
  // +1.74 MB for Notes, measured against main at 21,205,543 bytes. Almost all
  // of it is in 53 chunks that load only when Notes is on: 3Dmol (572 KB) and
  // the SMILES drawer (189 KB) for molecule blocks, KaTeX's mhchem (32 KB), the
  // Notes workspace, editor, graph and graph worker, icons and emoji grid (about
  // 750 KB), and code highlighting grammars. The entry grows 97 KB, to 4,967,488
  // bytes, for the Notes settings, the shared command dialog, the front matter
  // reader and the shared docking helpers. The combined graph measures
  // 22,949,633 bytes on macOS.
  // +61 KB for the second Notes audit: find and replace in notes, the Mermaid
  // remote-load guard, the conflict copy dialog, Zotero search in note
  // citations, the trusted image hosts list and the shared suggestion menu.
  // The entry grows 8 KB, to 4,975,382 bytes. The combined graph measures
  // 23,010,241 bytes on macOS.
  // +70 KB, on top of main's 27,100,000, for the Markdown toolbar in Code
  // mode and the shared comment kit: the Code toolbar runs Visual's commands
  // on a parsed slice of the source and hands typing over without moving
  // words, and comment threads, reactions, mentions and chat drafts are one
  // kit with the web app. The entry measures 5,037,657 bytes. The combined graph
  // measures 27,156,173 bytes on macOS. Live editing with an online LaTeX
  // service adds 60,228 bytes, for 27,216,401 in all.
  // +15 KB, on top of 27,230,000, for Notes phase 5. Comments in shared notes
  // add 9.4 KB (comment ranges and margin markers in the note, Add comment and
  // the Comments side view) and posts from X add 6.1 KB (the x-post block, its
  // paste choice, paper export and the live-post setting), 15,569 bytes in all.
  // The entry measures 4,994,041 bytes, and the combined graph 27,231,970
  // bytes on macOS.
  // +22 KB, on top of 27,245,000, for 0.4.13's manual-test fixes, the figure
  // layer for PDF dark mode, the sidebar's More menu and the logging that
  // tells errors from warnings and notes. CI measured 27,237,617 bytes before
  // them and 27,259,437 after, and macOS 27,259,966 with the last log fixes.
  // +40 KB, on top of 27,275,000, for the fixes from the 0.4.13 audit: one
  // grouped row per kind of live-editing notice, the frame host that notes and
  // decks now share, typing presence kept out of the comment kit, start
  // refusals shown on the live button, the windowed Logs list and five new
  // strings in every locale. macOS measured 27,259,966 bytes before them and
  // 27,300,271 after.
  // +10 KB, on top of 28,885,000, for typing completions that hold up at full
  // speed (environment partners, ranked lists, the server sync wait), the new
  // empty-state scenes and the dictation fixes. CI measured 28,866,570 bytes
  // before them; macOS measures 28,883,420 after, and Windows builds 2,158
  // bytes more. The empty-state scenes moved out of the entry at the same
  // time, which now measures 5,142,205 bytes.
  // +25 KB, on top of 28,895,000, for right-to-left text that follows each
  // command's own name (about 13 KB in the editor) and the right-to-left font
  // setting, whose strings add 8 KB over the 22 catalogs.
  // +10 KB, on top of 28,920,000, for the PDF sync default in Settings and its
  // English strings. CI measured 28,889,865 bytes before it and 28,895,034
  // after, and Windows builds 2,138 bytes more.
  // +230 KB, on top of 28,970,000, for Actions: the command model and its
  // importers, the runner, the menu, the questions, the output pane, the
  // action editor with its text view, the starter packs and the command
  // palette's lists. All of it loads with its first use, and the entry stays
  // under its own limit. A Windows build measures 29,180,082 bytes.
  // +20 KB, on top of 29,240,000, for image fields in Typst forms (the image
  // card, the picker and their strings). A Windows build measures 29,231,647
  // bytes before them and 29,251,288 after.
  // +145 KB, on top of 29,260,000, for the gaps closed against TeXstudio,
  // Texmaker, LaTeX Workshop and LaTeX Suite (recipes, formatting, LanguageTool,
  // tables, sections, project replace, scroll sync, R documents and more). About
  // 90 KB of it is 260 new strings in 22 catalogs.
  // +25 KB, on top of 29,405,000, for snippets with their own shortcuts and the
  // menu that wraps selected text. The snippet engine still loads with its first
  // use.
  // +250 KB, on top of 29,430,000, for the live LaTeX and Typst pages. Three
  // Typst renderers, one for each Tinymist version, take 149 KB of it, and one
  // of them loads when a Typst project shows live pages. A Windows build
  // measures 29,661,066 bytes with them.
  // +92 KB, on top of 29,698,000, for workspaces and folders, nearly all of it
  // the entry growth above. The graph measures 29,756,841 bytes on macOS.
  // +20 KB, on top of 29,790,000, for the entry growth above, the compiler
  // options in Settings and the texts translated from English. The graph
  // measures 29,797,813 bytes on macOS, and about 2 KB more on Windows.
  // +65 KB, on top of 29,810,000, for the entry growth above and the editor's
  // five visual aids, which are 30 KB. The graph measures 29,861,194 bytes on
  // macOS, and 29,879,107 after the PR #727 audit and IME fixes.
  totalJavaScript: 29_895_000,
  // Russian is the largest catalog. Main measures 983,290 bytes, and the
  // translated Notes settings, shortcuts, errors and agent strings add 13,383.
  // Live editing with an online LaTeX service adds 17,172 more, for 1,013,845.
  // The PDF sync default takes it from 1,125,458 to 1,127,801.
  // The Notes namespace itself is its own lazy chunk. This gate is here to
  // catch a catalog bundled twice, which adds hundreds of KB, so real growth
  // raises it by a small step. With the right-to-left font setting as well it
  // measures 1,128,411. The keyboard profiles come on top. Actions add the names
  // of their menu, shortcuts and errors, for 1,137,632. The rest of their text is
  // a lazy chunk of its own. Main measures 1,144,365, and image fields in Typst
  // forms take it to 1,145,738.
  // The 260 strings of the features above add 25 KB.
  // The names of the Wrap text snippets and what a snippet's shortcut can say
  // add 1,548. The live pages take it to 1,178,606.
  // The names and messages of workspaces and folders take it to 1,187,239.
  // The default app and project code texts, translated from English, take it to
  // 1,190,370.
  // The compiler options and the messages about compile errors take it to
  // 1,200,413.
  largestLocaleChunk: 1_205_000,
  // +2 KB, on top of 400,000, for scrollbars that show under the pointer or all
  // the time, and the pane handles that make room for them. Main measures
  // 399,167 bytes, and 400,861 with them. Actions take it to 402,907, and the
  // live pages to 404,367.
  // Workspaces and folders add 8 KB, most of it the geometry of the folder
  // tile, for 412,243.
  // The colors for matching brackets and changed lines, in every editor theme,
  // take it to 414,739.
  largestCss: 416_000,
  artifactRuntime: 2_790_000,
  harperWasm: 19_000_000,
  // The real worker and the independently loaded recovery module are each
  // emitted once. The recovery module is lazy and never affects startup.
  // (The startup-experience lazy split made rollup share the pdf.js MAIN
  // library between async consumers; that chunk briefly adopted the
  // pdf.worker URL-facade's name and false-positived here. It is pinned to
  // the "pdfjs-lib" manual chunk in vite.config.ts, so this gate stays
  // strict: exactly one real worker.)
  pdfWorkers: 1,
  pdfFallbacks: 1,
};

const allJavascript = assets.filter((asset) => /\.(?:js|mjs)$/.test(asset.name));
const isLocaleChunk = (asset) => /^locale-[A-Za-z]+(?:-[A-Za-z]+)?-[^.]+\.js$/.test(asset.name);
const localeChunks = allJavascript.filter(isLocaleChunk);
const javascript = allJavascript.filter((asset) => !isLocaleChunk(asset));
const css = assets.filter((asset) => asset.name.endsWith(".css"));
const workers = assets.filter((asset) => /^pdf\.worker-[^.]+\.js$/.test(asset.name));
const fallbacks = assets.filter((asset) => /^pdf\.worker\.min-[^.]+\.js$/.test(asset.name));
const harper = assets.find((asset) => asset.name.startsWith("harper_wasm_bg-"));
const failures = [];
const largestJavaScript = Math.max(0, ...javascript.map((asset) => asset.bytes));
const totalJavaScript = javascript.reduce((total, asset) => total + asset.bytes, 0);
const largestCss = Math.max(0, ...css.map((asset) => asset.bytes));
const productionTextArtifacts = await Promise.all([
  ...javascript.map(async (asset) => [
    `assets/${asset.name}`,
    await readFile(new URL(asset.name, root), "utf8"),
  ]),
  ...css.map(async (asset) => [
    `assets/${asset.name}`,
    await readFile(new URL(asset.name, root), "utf8"),
  ]),
  (async () => [
    "index.html",
    await readFile(new URL("../dist/index.html", import.meta.url), "utf8"),
  ])(),
]);
const tauriConfig = JSON.parse(
  await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
);
const katexFontReferences = new Set(
  productionTextArtifacts.flatMap(([name, source]) =>
    name.endsWith(".css")
      ? [...source.matchAll(/url\(["']?(?:\/assets\/)?(KaTeX_[^)"']+\.(?:woff2?|ttf))["']?\)/g)]
          .map((match) => match[1])
      : [],
  ),
);
const missingKatexFonts = [...katexFontReferences].filter(
  (font) => !assets.some((asset) => asset.name === font),
);
const csp = tauriConfig?.app?.security?.csp;
const fontDirective = typeof csp === "string"
  ? csp.split(";").find((directive) => directive.trim().startsWith("font-src "))
  : undefined;
const fontSources = fontDirective?.trim().split(/\s+/).slice(1) ?? [];

if (largestJavaScript > limits.largestJavaScript) {
  failures.push(`largest JavaScript asset is ${largestJavaScript} bytes`);
}
const largestLocaleChunk = Math.max(0, ...localeChunks.map((asset) => asset.bytes));
if (largestLocaleChunk > limits.largestLocaleChunk) {
  failures.push(`largest locale chunk is ${largestLocaleChunk} bytes`);
}
const indexHtml = productionTextArtifacts.find(([name]) => name === "index.html")?.[1] ?? "";
const entrySrc = indexHtml.match(/<script[^>]+src="\/assets\/([^"]+\.js)"/)?.[1];
const entryAsset = entrySrc ? assets.find((asset) => asset.name === entrySrc) : undefined;
const hasExternalStylesheet = /<link[^>]+rel="stylesheet"[^>]+href="\/assets\/[^"]+\.css"/i.test(
  indexHtml,
);
const hasSplashStyles = productionTextArtifacts.some(
  ([name, source]) => name.endsWith(".css") && source.includes("#oleafly-splash"),
);
if (!entryAsset) {
  failures.push("entry JavaScript chunk not found in dist/index.html");
} else if (entryAsset.bytes > limits.entryJavaScript) {
  failures.push(`entry JavaScript is ${entryAsset.bytes} bytes`);
}
if (!hasExternalStylesheet) {
  failures.push("dist/index.html has no external production stylesheet");
}
if (!hasSplashStyles) {
  failures.push("production CSS does not contain the boot splash styles");
}
if (katexFontReferences.size < 4) {
  failures.push(`production CSS references only ${katexFontReferences.size} KaTeX font assets`);
}
if (missingKatexFonts.length > 0) {
  failures.push(`KaTeX font assets are missing: ${missingKatexFonts.join(", ")}`);
}
if (!(fontSources.includes("'self'") && fontSources.includes("data:"))) {
  failures.push("Tauri CSP must allow self-hosted and inlined KaTeX fonts");
}
if (totalJavaScript > limits.totalJavaScript) {
  failures.push(`total JavaScript is ${totalJavaScript} bytes`);
}
if (largestCss > limits.largestCss) {
  failures.push(`largest CSS asset is ${largestCss} bytes`);
}
const artifactRuntime = await stat(new URL("../dist/artifact-runtime/react-runtime.js", import.meta.url)).then(
  (file) => file.size,
  () => null,
);
if (artifactRuntime === null) {
  failures.push("dist/artifact-runtime/react-runtime.js is missing");
} else if (artifactRuntime > limits.artifactRuntime) {
  failures.push(`artifact runtime is ${artifactRuntime} bytes`);
}
if (!harper || harper.bytes > limits.harperWasm) {
  failures.push(`Harper WASM is ${harper?.bytes ?? 0} bytes`);
}
if (workers.length !== limits.pdfWorkers) {
  failures.push(`PDF worker count is ${workers.length}`);
} else {
  const workerModule = await import(new URL(workers[0].name, root).href);
  if (typeof workerModule.WorkerMessageHandler?.setup !== "function") {
    failures.push("PDF worker does not export WorkerMessageHandler");
  }
}
if (fallbacks.length !== limits.pdfFallbacks) {
  failures.push(`PDF fallback count is ${fallbacks.length}`);
} else {
  const fallbackSource = await readFile(new URL(fallbacks[0].name, root), "utf8");
  if (!/export\{[^}]*WorkerMessageHandler/.test(fallbackSource)) {
    failures.push("PDF fallback does not export WorkerMessageHandler");
  }
}
if (assets.some((asset) => asset.name.startsWith("binaryInlined-"))) {
  failures.push("Harper is embedded in JavaScript");
}
try {
  assertNoProductionDevHookTokens(productionTextArtifacts);
  assertNoTauriStyleNonceTriggers(productionTextArtifacts);
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
}
const pdfjs = await measurePdfjsAssets(new URL("../dist/pdfjs/", import.meta.url));
failures.push(...pdfjsAssetFailures(pdfjs));

if (failures.length > 0) {
  throw new Error(failures.join("\n"));
}

console.log(
  JSON.stringify({
    largestJavaScript,
    entryJavaScript: entryAsset?.bytes ?? 0,
    totalJavaScript,
    localeChunks: localeChunks.length,
    largestLocaleChunk,
    largestCss,
    artifactRuntime,
    harperWasm: harper.bytes,
    pdfWorkers: workers.length,
    pdfFallbacks: fallbacks.length,
    katexFonts: katexFontReferences.size,
    pdfjs: pdfjsAssetSummary(pdfjs),
    devHookTokens: 0,
  }),
);
