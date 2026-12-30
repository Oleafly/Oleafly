# Third-Party Licenses

Oleafly is distributed under the [GNU AGPL v3 or later](LICENSE). It bundles
third-party open-source components, each under its own license, listed below.
The build accepts the licenses listed in `src-tauri/deny.toml`, including
permissive licenses and specifically reviewed licenses such as MPL-2.0.

This file lists the **direct** dependencies Oleafly ships. Their transitive
dependencies are checked by the automated license policy. The full, authoritative license
text for every JavaScript package is under `node_modules/<pkg>/LICENSE`, and for
every Rust crate under its source in the Cargo registry.

To regenerate a complete, transitive report:

```sh
pnpm licenses list --prod          # JavaScript / frontend
cargo install cargo-about && cargo about generate about.hbs   # Rust / backend
```

---

## Bundled binary

| Component | Purpose | License |
|---|---|---|
| [Tectonic](https://tectonic-typesetting.github.io/) | LaTeX compiler (sidecar) | MIT |
| [Biber 2.17](https://sourceforge.net/projects/biblatex-biber/) | Bibliography backend for biblatex (`tectonic-biber` sidecar, version-pinned to Tectonic’s biblatex). Modified: `scripts/biber/harden-biber.mjs` lists every change, and the Linux ARM64 build also carries upstream commit d9e96171. | Artistic-2.0 / GPL-1.0-or-later |
| Libraries packed into the Linux ARM64 Biber by `scripts/biber/build-linux.sh` | Perl 5.32 and the CPAN modules in `scripts/biber/cpan-lock.txt`, btparse, libxml2, libxslt, ICU 67, OpenSSL 1.1, libgcrypt, libgpg-error, zlib, bzip2, liblzma, Berkeley DB 5.3, GDBM, libcrypt, libstdc++ | Each under its own license; see the Debian 11 package copyright files |
| [Pandoc 3.9.0.2](https://github.com/jgm/pandoc/releases/tag/3.9.0.2) | Document converter (separate sidecar process) | GPL-2.0-or-later |
| [Typst](https://github.com/typst/typst) | Typst compiler 0.15.1 (sidecar) | Apache-2.0 |
| [Tinymist 0.15.8](https://github.com/Myriad-Dreamin/tinymist/tree/v0.15.8) | Typst language server (checksum-pinned upstream archive resource), © 2023–2025 Myriad Dreamin and Nathan Varner | Apache-2.0 |

Pandoc is an unmodified program that Oleafly starts as a separate process. Its
complete license is included at
`resources/licenses/pandoc-3.9.0.2-COPYING.md`. The corresponding source for
the exact bundled version is available from the
[3.9.0.2 source tag](https://github.com/jgm/pandoc/tree/3.9.0.2) and the
[source archive](https://github.com/jgm/pandoc/archive/refs/tags/3.9.0.2.tar.gz).
`scripts/fetch-pandoc.sh` downloads the release archive for each target and
checks it against these SHA-256 digests before extracting the executable:

| File | SHA-256 |
|---|---|
| `pandoc-3.9.0.2-arm64-macOS.zip` | `6e9eca844076bcbb599bbeebbba78a70f93b5307782b85c2c272872812c88875` |
| `pandoc-3.9.0.2-linux-arm64.tar.gz` | `b6d21e8f9c3b15744f5a7ab40248019157ed7793875dbe0383d4c82ff572b528` |
| `pandoc-3.9.0.2-linux-amd64.tar.gz` | `a69abfababda8a56969a254b09f9553a7be89ddec00d4e0fe9fd585d71a67508` |
| `pandoc-3.9.0.2-windows-x86_64.zip` | `c97542f2800f446e788d9f74237856d995421ad1bb3cc8324286840c5f272d3a` |
| `COPYING.md` (license text) | `9d56cac92294e206af026a5502bee0fed77200b08b51ec28aa63c9efda4dcfdd` |

The exact Tinymist 0.15.8 license is shipped in every application bundle at
`resources/licenses/tinymist-0.15.8-LICENSE`, alongside exactly one
target-specific unmodified release archive under
`resources/language-servers/tinymist/0.15.8/`. Upstream has no `NOTICE` file
at the pinned tag.

## Downloaded when someone asks for it

| Component | Purpose | License |
|---|---|---|
| [TeXyoN 0.4.2](https://github.com/texyon-org/texyon/tree/vscode-v0.4.2) | Live LaTeX pages, in a process of its own. Not in the installers: the unmodified release is downloaded, and checked against its SHA-256 digest in `src-tauri/resources/latex-live.json`, when someone picks Live in a LaTeX project | AGPL-3.0-or-later |

## Backend (Rust crates)

| Crate | License |
|---|---|
| tauri, tauri-build | Apache-2.0 OR MIT |
| tauri-plugin-shell / -dialog / -updater / -process / -single-instance / -notification | Apache-2.0 OR MIT |
| serde, serde_json | MIT OR Apache-2.0 |
| reqwest | MIT OR Apache-2.0 |
| base64 | MIT OR Apache-2.0 |
| flate2 | MIT OR Apache-2.0 |
| biblatex | MIT OR Apache-2.0 |
| statrs | MIT |
| rapidfuzz | MIT |
| zip | MIT |
| agent-client-protocol, agent-client-protocol-schema | Apache-2.0 |
| harper-core | Apache-2.0 |
| lopdf, pdf-extract | MIT |
| fancy-regex | MIT |
| dom_query | MIT |
| encoding_rs | (Apache-2.0 OR MIT) AND BSD-3-Clause |
| chardetng | Apache-2.0 OR MIT |
| tex-fmt | MIT |
| notify-rust | MIT OR Apache-2.0 |
| rpassword | Apache-2.0 |
| similar | Apache-2.0 |
| toml_edit, roxmltree | MIT OR Apache-2.0 |
| anstream, anstyle | MIT OR Apache-2.0 |

## Browser app (Rust crates compiled to WebAssembly)

The browser app that the collaboration server serves runs the desktop's
SyncTeX code compiled to WebAssembly (`oleafly_synctex.wasm`). These crates
are compiled into it:

| Crate | License |
|---|---|
| flate2, with miniz_oxide | MIT OR Apache-2.0 (miniz_oxide: MIT OR Zlib OR Apache-2.0) |
| serde, serde_json | MIT OR Apache-2.0 |
| unicode-normalization | MIT OR Apache-2.0 |

## Frontend (JavaScript / npm, bundled into the app)

| Package | License |
|---|---|
| @ai-sdk/anthropic, @ai-sdk/openai, @ai-sdk/react, ai | Apache-2.0 |
| @tauri-apps/api | Apache-2.0 OR MIT |
| @tauri-apps/plugin-dialog / -process / -shell / -updater | MIT OR Apache-2.0 |
| @codemirror/* (autocomplete, commands, lang-*, language, legacy-modes, lint, search, state, view) | MIT |
| @xterm/xterm, @xterm/addon-fit / -search / -unicode11 / -webgl | MIT |
| @lezer/highlight | MIT |
| @citation-js/core, @citation-js/plugin-bibtex, @citation-js/plugin-csl | MIT |
| @replit/codemirror-vim | MIT |
| @radix-ui/react-context-menu / -select / -slot | MIT |
| react, react-dom | MIT |
| react-markdown, remark-gfm | MIT |
| react-resizable-panels | MIT |
| zustand | MIT |
| zod | MIT |
| katex | MIT |
| mathjax-full | Apache-2.0 |
| xlsx (SheetJS) | Apache-2.0 |
| harper.js | Apache-2.0 |
| hunspell-asm | MIT |
| pdfjs-dist | Apache-2.0 |
| @myriaddreamin/typst-ts-renderer 0.6.1-rc4, 0.7.0-rc1 and 0.8.0-rc3 | Apache-2.0 |
| class-variance-authority | Apache-2.0 |
| clsx, tailwind-merge, cmdk | MIT |
| canvas-confetti | ISC |
| lucide-react | ISC |

## Fonts

| Font | Where | License |
|---|---|---|
| KaTeX fonts | math rendering (via `katex`) | MIT |
| Geist | UI typeface | SIL Open Font License 1.1 |

## Bundled data

| Data | Where | License |
|---|---|---|
| [unimathsymbols.txt](http://milde.users.sourceforge.net/LUCR/Math/), © 2011 Günter Milde | `public/latex-intelligence/unimath.json`, a modified form of that file | LPPL 1.3+ |
| Files from TeX Live 2022 packages | `resources/tex-starter/tex-starter.tar.zst` in the installers, 947 unmodified files that common LaTeX documents need, built by `scripts/fetch-tex-starter.mjs` | LPPL, GPL, OFL, GUST Font License and others. `src-tauri/resources/licenses/tex-starter-SOURCE.md`, which ships with the app, lists every package and where to get complete copies |
| Moby Thesaurus II, by Grady Ward | the English synonyms in `src-tauri/resources/thesaurus-en.gz`, made by `scripts/build-thesaurus.mjs`, which picks and ranks a part of the list | Public domain |
| Word frequency list from [Harper](https://github.com/automattic/harper) | read by `scripts/build-thesaurus.mjs` to rank those synonyms; the list itself is not shipped | Apache-2.0 |
| [LaTeX Workshop](https://github.com/James-Yu/LaTeX-Workshop), © James Yu | compile-log parsers ported to TypeScript in `packages/latex/src/compile-log/` | MIT |
| [LaTeX Workshop](https://github.com/James-Yu/LaTeX-Workshop), © James Yu | the math `@` shortcuts in `src/features/snippets/packs/builtin-latex-at.json`, taken from its `data/at-suggestions.json` | MIT |
| [Citation Style Language styles](https://github.com/citation-style-language/styles) | eight bundled styles through Citation.js and `src/assets/csl/` | CC BY-SA 3.0 |
| [llama.cpp icon](https://github.com/ggml-org/llama-brand), © ggml-org | the llama.cpp provider logo in `src/components/settings/IntegrationBrandIcons.tsx`, drawn in one colour | CC BY-NC 4.0, with ggml-org's [permission](https://github.com/ggml-org/llama-brand/blob/master/BRAND-USAGE.md) to ship the mark in software that refers to llama.cpp |
| [Git logo](https://git-scm.com/community/logos), by Jason Long | the Git tab icon in Settings > Integrations, from `src/components/settings/GitBrandIcon.tsx`, drawn in one colour | CC BY 3.0 |
| [Grommet Icons](https://github.com/grommet/grommet-icons), © Hewlett Packard Enterprise Development LP | the PDF icon on the preview's PDF tab, the layout switch and PDF files in the file tree, `DocumentPdf` in `src/components/ui/extra-icons.ts` | Apache-2.0 |

The LaTeX completion catalogs in `public/latex-intelligence` are generated by
`scripts/latex-corpus-build.mjs`, which reads each package's own source from a
TeX Live installation. They are our own output; `manifest.json` records the TeX
Live release they were built from.

## Adapted text

| Source | Where | License |
|---|---|---|
| [OpenResearch](https://github.com/alphaXiv/OpenResearch), Copyright (c) 2026 alphaXiv | ideas in the bundled `oleafly-experiment-loop` and `oleafly-literature-sweep` skills (`src-tauri/resources/skills/`) | MIT |
| [editorcn](https://github.com/shadcn-labs/editorcn) (commit 357e7ec), Copyright (c) 2026 Abdullah Mukadam | patterns for the rich-text toolbar and selection menu: when the menu shows, its button set, clear formatting and paragraph alignment, rewritten in `src/components/editor/rich-text-controls.tsx` and `src/components/notes/note-selection-menu.tsx` | MIT |

The skills are written in our own words. The MIT notice for OpenResearch:

```
MIT License

Copyright (c) 2026 alphaXiv

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

The toolbar and selection menu code is our own; editorcn carries the same MIT
notice as above, with "Copyright (c) 2026 Abdullah Mukadam" in place of the
alphaXiv line.

Attribution notices for Oleafly itself are in [NOTICE](NOTICE). If you
redistribute Oleafly or a derivative, keep this file and the notices it
references, per the terms of each component's license.
