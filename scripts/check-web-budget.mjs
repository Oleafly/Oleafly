import { readFile, readdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { measurePdfjsAssets, pdfjsAssetFailures, pdfjsAssetSummary } from "./pdfjs-asset-budget.mjs";

const dist = new URL("../web/dist/", import.meta.url);
const assetsDir = new URL("assets/", dist);

const limits = {
  startupJavaScript: 461_000,
  // +30 KB for the shared comment kit (threads, reactions, mentions and the
  // offline outbox) after merging main: 7,586,079 bytes measured.
  // +12 KB for 0.4.13's manual-test fixes, the figure layer that keeps
  // pictures in their own colors in PDF dark mode, and the sidebar's More
  // menu: 7,591,288 bytes before them, 7,603,699 after.
  // +13 KB for the script-group rules that load with the editor: a^(0) and
  // \frac{x^10}{2} keep their braces, and \sum_i=1 groups its limit.
  // 6,302,740 bytes before them, 6,315,723 after.
  // +8 KB for typing completions that hold up at full speed (environment
  // partners, ranked lists, the server sync wait) and the new empty-state
  // scenes: 6,347,979 bytes before them, 6,354,666 after.
  // +14 KB for right-to-left text that follows each command's own name: the
  // nested line reader, Home and End by row, and the marks for the
  // right-to-left font add about 13 KB to the editor.
  // +30 KB for image fields in Typst forms (the image card, the picker and
  // their strings): 6,394,986 bytes before them, about 6,422,300 after.
  // +25 KB for the editor features people miss from other LaTeX editors: math
  // keys, project macros, table tools, section moves, bookmarks and folds, about
  // 6,447,200 bytes with them.
  // +54 KB for folding and coloring BibTeX in LaTeX files and for the editor's
  // five visual aids. The aids are 35 KB of it and load only when one is on:
  // 6,446,931 bytes before them, 6,500,141 after, and 6,505,727 with the
  // follow-up fixes.
  totalJavaScript: 6_515_000,
  wasm: {
    oleafly_synctex: 360_000,
  },
};

const names = await readdir(assetsDir);
const assets = await Promise.all(
  names.map(async (name) => ({ name, bytes: (await stat(fileURLToPath(new URL(name, assetsDir)))).size })),
);
const byName = new Map(assets.map((asset) => [asset.name, asset]));
const javascript = assets.filter((asset) => asset.name.endsWith(".js"));
const modules = assets.filter((asset) => asset.name.endsWith(".wasm"));

const indexHtml = await readFile(new URL("index.html", dist), "utf8");
const entryName = indexHtml.match(/<script[^>]+src="\/web\/assets\/([^"]+\.js)"/u)?.[1];
const failures = [];
if (!entryName || !byName.has(entryName)) failures.push("the entry chunk named in web/dist/index.html is missing");

const sources = new Map(
  await Promise.all(
    javascript.map(async (asset) => [asset.name, await readFile(new URL(asset.name, assetsDir), "utf8")]),
  ),
);

// Static imports only: `import ... from "./x.js"`, `export ... from "./x.js"`
// and bare `import "./x.js"`, not `import("./x.js")`, which is what loads on
// demand.
const STATIC_IMPORT = /(?:(?:^|[;\s}])import|\bfrom)\s*["']\.\/([^"']+)["']/gu;
const startup = new Set();
const queue = entryName ? [entryName] : [];
for (const preload of indexHtml.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\/web\/assets\/([^"]+\.js)"/gu)) {
  queue.push(preload[1]);
}
while (queue.length > 0) {
  const name = queue.shift();
  const text = sources.get(name);
  if (startup.has(name) || text === undefined) continue;
  startup.add(name);
  for (const [, target] of text.matchAll(STATIC_IMPORT)) {
    if (target.endsWith(".js")) queue.push(target);
  }
}

const sum = (items) => items.reduce((total, asset) => total + asset.bytes, 0);
const startupJavaScript = sum([...startup].map((name) => byName.get(name)));
const totalJavaScript = sum(javascript);

if (startupJavaScript > limits.startupJavaScript) failures.push(`startup JavaScript is ${startupJavaScript} bytes`);
if (totalJavaScript > limits.totalJavaScript) failures.push(`total JavaScript is ${totalJavaScript} bytes`);
for (const module of modules) {
  const name = module.name.replace(/-[\w-]{8}\.wasm$/u, "");
  const limit = limits.wasm[name];
  if (limit === undefined) failures.push(`${module.name} has no size limit; add it to the budget`);
  else if (module.bytes > limit) failures.push(`${module.name} is ${module.bytes} bytes, over ${limit}`);
}
for (const [name, text] of sources) {
  if (text.includes("Oleafly test engine")) failures.push(`${name} carries the test engine, which production builds leave out`);
}
const pdfjs = await measurePdfjsAssets(new URL("pdfjs/", dist));
failures.push(...pdfjsAssetFailures(pdfjs));

if (failures.length > 0) throw new Error(failures.join("\n"));

console.log(
  JSON.stringify({
    startupChunks: startup.size,
    startupJavaScript,
    totalJavaScript,
    wasm: Object.fromEntries(modules.map((module) => [module.name, module.bytes])),
    pdfjs: pdfjsAssetSummary(pdfjs),
  }),
);
