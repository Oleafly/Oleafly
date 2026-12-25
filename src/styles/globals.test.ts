import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EDITOR_THEME_IDS, editorThemeSurface } from "../lib/editor-themes";

const styles = readFileSync(new URL("./globals.css", import.meta.url), "utf8").replace(/\r\n/gu, "\n");

function sourceFiles(root: URL): string[] {
  const directory = fileURLToPath(root);
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.(css|tsx?)$/.test(path) && !path.includes("node_modules") && !/\.test\.tsx?$/.test(path))
    .map((path) => join(directory, path));
}

function blockAfter(start: number): string {
  const open = styles.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < styles.length; index += 1) {
    if (styles[index] === "{") depth += 1;
    else if (styles[index] === "}") {
      depth -= 1;
      if (depth === 0) return styles.slice(open + 1, index);
    }
  }
  return "";
}

function rule(selector: string): string {
  let start = styles.indexOf(`\n${selector} {`);
  while (start > 0 && styles[start - 1] === ",") start = styles.indexOf(`\n${selector} {`, start + 1);
  return start < 0 ? "" : blockAfter(start + 1);
}

function mediaStart(query: string, containing: string): number {
  let from = 0;
  for (;;) {
    const start = styles.indexOf(`@media ${query} {`, from);
    if (start < 0 || blockAfter(start).includes(containing)) return start;
    from = start + 1;
  }
}

function mediaBlock(query: string, containing: string): string {
  const start = mediaStart(query, containing);
  return start < 0 ? "" : blockAfter(start);
}

function declaration(block: string, property: string): string {
  return new RegExp(`(?:^|[\\s;{])${property}:\\s*([^;]+);`, "u").exec(block)?.[1].trim() ?? "";
}

function mixFallback(value: string): string | null {
  return /^color-mix\(in [a-z]+, (var\(--[a-z-]+\)|[a-zA-Z]+)/u.exec(value)?.[1] ?? null;
}

const lightTheme = rule(":root,\n.light");
const darkTheme = rule(".dark");
const themeInline = rule("@theme inline");

describe("desktop scrollbars", () => {
  it("draws one thin, light thumb that shows only while its scroller moves or the pointer is on its scrollbar", () => {
    expect(styles).toContain(":where(body, body *)::-webkit-scrollbar {\n  width: 8px;\n  height: 8px;");
    expect(styles).toContain(":where(body, body *) {\n  --ofl-scroll-thumb: transparent;\n}");
    expect(styles).toContain(
      ":root {\n  --ofl-scroll-thumb-ink: oklch(0.5 0.04 250);\n  --ofl-scroll-thumb-mix: 14%;\n  --ofl-scroll-thumb-active-mix: 28%;\n}",
    );
    expect(styles).toContain(
      ".dark {\n  --ofl-scroll-thumb-ink: var(--foreground);\n  --ofl-scroll-thumb-mix: 16%;\n  --ofl-scroll-thumb-active-mix: 30%;\n}",
    );
    expect(styles).toContain(
      "[contenteditable] *):hover) {\n  --ofl-scroll-thumb: color-mix(in srgb, var(--ofl-scroll-thumb-ink) var(--ofl-scroll-thumb-mix), transparent);",
    );
    expect(styles).toContain(
      "border-width: 1px;\n  background-color: color-mix(in srgb, var(--ofl-scroll-thumb-ink) var(--ofl-scroll-thumb-active-mix), transparent);",
    );
    expect(styles).toContain("border: 2px solid transparent;\n  border-radius: 999px;\n  background: var(--ofl-scroll-thumb) padding-box;");
    expect(styles).toContain(":where([data-scrollbar-shown=\"hover\"], [data-scrollbar-shown-inside=\"hover\"] :is([contenteditable], [contenteditable] *):hover)::-webkit-scrollbar-thumb,");
    expect(styles).not.toContain(":where(body, body *):hover");
  });

  it("keeps every kind of scrollbar in view while the setting asks for it", () => {
    expect(styles).toContain(":where([data-scrollbars-always] *, [data-scrollbar-shown],");
    expect(styles).toContain(":root:not([data-scrollbars-always]) .xterm:not([data-scrollbar-shown]) .scrollbar:not(:has(.slider.active)) {");
    const always = rule("[data-scrollbars-always] [data-overlay-scrollbar],\n[data-scrollbars-always] [data-terminal-scrollable] .scrollbar.vertical");
    expect(declaration(always, "visibility")).toBe("inherit");
    expect(declaration(always, "opacity")).toBe("1 !important");
    expect(declaration(always, "pointer-events")).toBe("auto !important");
  });

  it("never sets the standard scrollbar properties that switch WebKit back to the native scroller", { timeout: 60_000 }, () => {
    const offenders = [new URL("../", import.meta.url), new URL("../../packages/", import.meta.url)]
      .flatMap(sourceFiles)
      .filter((path) => /scrollbar-width:\s*thin|scrollbar-color\s*:|scrollbarWidth:\s*"thin"|scrollbarColor\s*:/.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("assistant mascot motion", () => {
  it("animates only the blink with a reduced-motion fallback", () => {
    expect(styles).toContain("@keyframes oleafly-assistant-blink");
    expect(styles).toContain("@keyframes oleafly-assistant-hover-blink");
    expect(styles).not.toContain("@keyframes oleafly-assistant-nod");
    expect(styles).toContain(".oleafly-assistant-mascot-blink");
    expect(styles).toContain("clip-path: inset(35.5% 39.5% 50.5% 33%)");
    expect(styles).toContain(
      "animation: oleafly-assistant-blink 2s steps(1, end) infinite",
    );
    expect(styles).toContain(
      ".oleafly-assistant-mascot:hover .oleafly-assistant-mascot-blink",
    );
    expect(styles).toContain(
      "animation: oleafly-assistant-hover-blink 320ms linear 1",
    );
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(styles).toContain("animation: none");
  });
});

describe("assistant composer", () => {
  it("fits its controls row through the toolbar fit, with no container queries left", () => {
    expect(styles).not.toContain("@container ai-composer");
    expect(styles).not.toMatch(/\.ai-composer-[a-z-]+\s*\{/u);
  });
});

describe("resizable panels", () => {
  it("drops the percentage max-height react-resizable-panels sets inline", () => {
    expect(styles).toMatch(
      /\[data-panel\],\s*\[data-panel\] > div\s*\{\s*max-height: none !important;\s*\}/u,
    );
  });
});

describe("app font", () => {
  it("leads every interface font stack with the chosen app font", () => {
    const stacks = [...styles.matchAll(/--font-sans:\s*([^;]+);/gu)].map(([, stack]) => stack);
    expect(stacks).toHaveLength(5);
    for (const stack of stacks) expect(stack.startsWith('var(--app-font, "Geist"), ')).toBe(true);
  });
});

describe("Zen mode editor width", () => {
  it("never narrows the editor to a centered column", () => {
    expect(styles).not.toMatch(/\[data-zen[^\]]*\][^{]*\.cm-(scroller|content)[^{]*\{[^}]*(padding-inline|max-width)/u);
  });
});

describe("text selection policy", () => {
  const unlayered = (() => {
    let depth = 0;
    let layerDepth = -1;
    let out = "";
    for (let index = 0; index < styles.length; index += 1) {
      const char = styles[index];
      if (char === "{") {
        if (layerDepth < 0 && /@layer[^;{]*$/u.test(styles.slice(Math.max(0, index - 80), index))) {
          layerDepth = depth;
        }
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
        if (depth === layerDepth) {
          layerDepth = -1;
          continue;
        }
      }
      if (layerDepth < 0) out += char;
    }
    return out;
  })();

  const block = (selector: RegExp) => selector.exec(unlayered)?.[1] ?? "";

  it("makes interface text unselectable by default", () => {
    const rule = block(/(?:^|\n)html,\s*body\s*\{([^}]*)\}/u);
    expect(rule).toMatch(/-webkit-user-select:\s*none;/u);
    expect(rule).toMatch(/(?:^|[^-])user-select:\s*none;/u);
  });

  it("keeps every editable surface selectable", () => {
    const rule = block(
      /input,\s*textarea,\s*\[contenteditable\]:not\(\[contenteditable="false"\]\),\s*\.cm-editor \.cm-content\s*\{([^}]*)\}/u,
    );
    expect(rule).toMatch(/-webkit-user-select:\s*text;/u);
    expect(rule).toMatch(/(?:^|[^-])user-select:\s*text;/u);
  });

  it("writes the WebKit prefix next to every user-select declaration", () => {
    const plain = styles.match(/(?:^|[^-])user-select:\s*[a-z]+/gu) ?? [];
    const prefixed = styles.match(/-webkit-user-select:\s*[a-z]+/gu) ?? [];
    expect(plain.length).toBeGreaterThan(0);
    expect(prefixed).toHaveLength(plain.length);
  });

  it("shows the arrow over interface text and the I-beam only where text can be selected", () => {
    expect(styles).toMatch(/body\s*\{[^}]*cursor:\s*default;/u);
    expect(styles).toMatch(
      /\.select-text,\s*\.select-all,\s*\.cm-editor \.cm-content\[contenteditable="false"\]\s*\{\s*cursor:\s*auto;\s*\}/u,
    );
  });

  it("uses no outline, ring or shadow ring in the selection rules", () => {
    expect(block(/(?:^|\n)html,\s*body\s*\{([^}]*)\}/u)).not.toMatch(/outline|ring|box-shadow/u);
  });
});

describe("text smoothing", () => {
  const smoothingOn = { light: "auto", dark: "antialiased" } as const;

  it("keeps the system's smoothing for dark text on light surfaces and thins only light text on dark ones", () => {
    expect(styles).toMatch(/\n {2}body \{[^}]*-webkit-font-smoothing: var\(--font-smoothing\);/u);
    expect(styles).toMatch(/\n {2}:root \{[^}]*--font-smoothing: auto;/u);
    expect(styles).toMatch(/\n {2}\.dark \{[^}]*--font-smoothing: antialiased;/u);
  });

  it("gives every editor theme the smoothing of the surface it draws on", () => {
    for (const theme of EDITOR_THEME_IDS.filter((id) => id !== "system")) {
      const block = new RegExp(`\\[data-editor-theme="${theme}"\\] \\{([^}]*)\\}`, "u").exec(styles)?.[1] ?? "";
      expect(block, theme).toContain(`--font-smoothing: ${smoothingOn[editorThemeSurface(theme, "light")]};`);
    }
  });

  it("never fixes the smoothing outside the surface tokens", { timeout: 60_000 }, () => {
    const fixed =
      /-webkit-font-smoothing:\s*(?!var\()[a-z]|WebkitFontSmoothing:\s*["'`](?!var\()[a-z]|\s(?:subpixel-)?antialiased[\s"'`]|["'`](?:subpixel-)?antialiased\s/u;
    const roots = [new URL("../", import.meta.url), new URL("../../packages/", import.meta.url)];
    const offenders = roots.flatMap(sourceFiles).filter((file) => fixed.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("assistant surface tokens", () => {
  it("derives the raised surface and the message bubble from the theme in both themes", () => {
    expect(lightTheme).toContain("--surface-raised: var(--background);");
    expect(darkTheme).toContain("--surface-raised: color-mix(in srgb, var(--background) 97%, var(--foreground));");
    for (const theme of [lightTheme, darkTheme]) {
      expect(theme).toContain("--message-bubble: var(--primary);");
      expect(theme).toContain("--message-bubble-foreground: var(--primary-foreground);");
      expect(theme).toContain("--surface-sunken: color-mix(in srgb, var(--background) 92%, var(--foreground));");
    }
    expect(lightTheme).toContain("--composer-radius: 1rem;");
  });

  it("names the page background first in each surface mix, so WebKit without color-mix() paints the background and not the text colour", () => {
    const surfaces = [
      declaration(lightTheme, "--surface-sunken"),
      declaration(darkTheme, "--surface-sunken"),
      declaration(darkTheme, "--surface-raised"),
    ];
    expect(surfaces.map(mixFallback)).toEqual(["var(--background)", "var(--background)", "var(--background)"]);
  });

  it("exposes the tokens as Tailwind colours, a radius and an easing", () => {
    for (const line of [
      "--color-surface-raised: var(--surface-raised);",
      "--color-message-bubble: var(--message-bubble);",
      "--color-message-bubble-foreground: var(--message-bubble-foreground);",
      "--color-surface-sunken: var(--surface-sunken);",
      "--color-diff-insert-text: var(--diff-insert-text);",
      "--color-diff-delete-text: var(--diff-delete-text);",
      "--color-diff-collapsed: var(--diff-collapsed);",
      "--color-diff-collapsed-hover: var(--diff-collapsed-hover);",
      "--radius-composer: var(--composer-radius);",
    ]) {
      expect(themeInline).toContain(line);
    }
    expect(rule("@theme static")).toContain("--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);");
  });
});

describe("assistant shimmer", () => {
  const timeline = rule(".ai-shimmer.ai-shimmer-timeline,\n.ai-shimmer-overlay");
  const reducedMotion = mediaBlock("(prefers-reduced-motion: reduce)", ".ai-shimmer {");
  const forcedColours = mediaBlock("(forced-colors: active)", ".ai-shimmer-overlay");

  it("keeps the base shimmer every other surface uses at 1.6 s", () => {
    expect(styles).toContain(
      "@keyframes ai-shimmer {\n  0% { background-position: 200% 0; }\n  100% { background-position: -200% 0; }\n}",
    );
    expect(rule(".ai-shimmer")).toBe(`
  background: linear-gradient(
    90deg,
    var(--muted-foreground) 0%,
    var(--muted-foreground) 40%,
    var(--foreground) 50%,
    var(--muted-foreground) 60%,
    var(--muted-foreground) 100%
  );
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
  animation: ai-shimmer 1.6s linear infinite;
`);
    expect(rule(".ai-shimmer-icon")).toBe("\n  animation: ai-shimmer-icon 1.6s linear infinite;\n");
    expect(styles).toContain("@keyframes ai-shimmer-icon {");
  });

  it("sweeps a 4.5rem window in 30 steps over 2.2 s for the text shine and the overlay", () => {
    expect(rule("@keyframes ai-shimmer-timeline")).toContain("0% { background-position: -4.5rem 0, 0 0; }");
    expect(rule("@keyframes ai-shimmer-timeline")).toContain("100% { background-position: calc(100% + 4.5rem) 0, 0 0; }");
    expect(timeline).toContain("animation: ai-shimmer-timeline 2.2s steps(30) infinite;");
    expect(timeline).toContain("background-size: 4.5rem 100%, 100% 100%;");
    expect(timeline).toContain("background-repeat: no-repeat;");
    for (const stop of [
      "transparent 0,",
      "color-mix(in srgb, var(--foreground) 12%, transparent) 15%,",
      "color-mix(in srgb, var(--foreground) 55%, transparent) 35%,",
      "var(--foreground) 50%,",
      "color-mix(in srgb, var(--foreground) 55%, transparent) 65%,",
      "color-mix(in srgb, var(--foreground) 12%, transparent) 85%,",
      "transparent 100%",
    ]) {
      expect(timeline).toContain(stop);
    }
    expect(rule(".ai-shimmer.ai-shimmer-timeline")).toContain("--ai-shimmer-base: var(--muted-foreground);");
    expect(rule(".ai-shimmer-icon.ai-shimmer-timeline")).toBe(
      "\n  animation-duration: 2.2s;\n  animation-timing-function: steps(30);\n",
    );
  });

  it("draws the overlay copy over the label, out of reach of the pointer and of selection", () => {
    const overlay = rule(".ai-shimmer-overlay");
    for (const line of [
      "--ai-shimmer-base: transparent;",
      "position: absolute;",
      "inset: 0;",
      "pointer-events: none;",
      "-webkit-user-select: none;",
      "user-select: none;",
      "background-clip: text;",
      "-webkit-text-fill-color: transparent;",
    ]) {
      expect(overlay).toContain(line);
    }
  });

  it("stops the assistant shimmer under reduced motion and forced colours", () => {
    for (const block of [reducedMotion, forcedColours]) {
      expect(block).toMatch(/\.ai-shimmer\.ai-shimmer-timeline,\s*\.ai-shimmer-icon\.ai-shimmer-timeline\s*\{\s*animation: none;/u);
      expect(block).toMatch(/\.ai-shimmer-overlay\s*\{\s*display: none;\s*\}/u);
    }
    expect(forcedColours).toContain("-webkit-text-fill-color: currentColor;");
    expect(reducedMotion).toMatch(/\.ai-shimmer\s*\{\s*animation: none;\s*background: none;/u);
  });

  it("leaves a running label in the muted label colour under reduced motion, and in the system text colour under forced colours", () => {
    const still = (block: string) =>
      /\.ai-shimmer\.ai-shimmer-timeline,\s*\.ai-shimmer-icon\.ai-shimmer-timeline\s*\{([^}]*)\}/u.exec(block)?.[1] ?? "";
    expect(declaration(still(reducedMotion), "color")).toBe("var(--muted-foreground)");
    expect(declaration(still(forcedColours), "color")).toBe("CanvasText");
    expect(mediaStart("(forced-colors: active)", ".ai-shimmer-overlay")).toBeGreaterThan(
      mediaStart("(prefers-reduced-motion: reduce)", ".ai-shimmer {"),
    );
  });
});

describe("diff surface tokens", () => {
  const merge = styles.slice(
    styles.indexOf(".cm-changedLine.cm-changedLine.cm-changedLine.cm-changedLine"),
    styles.indexOf(".code-tokens"),
  );

  it("defines every diff token in both themes", () => {
    for (const token of [
      "--diff-insert",
      "--diff-insert-strong",
      "--diff-delete",
      "--diff-delete-strong",
      "--diff-delete-chunk",
      "--diff-insert-line",
      "--diff-delete-line",
      "--diff-insert-text",
      "--diff-delete-text",
      "--diff-collapsed",
      "--diff-collapsed-hover",
    ]) {
      expect(lightTheme).toMatch(new RegExp(`\\n {2}${token}: [^;]+;`, "u"));
      expect(darkTheme).toMatch(new RegExp(`\\n {2}${token}: [^;]+;`, "u"));
    }
    for (const theme of [lightTheme, darkTheme]) {
      expect(theme).toContain("--diff-delete-text: var(--destructive-text);");
      expect(theme).toContain("--diff-collapsed: var(--muted);");
    }
  });

  it("paints the merge views only from tokens", () => {
    expect(merge.length).toBeGreaterThan(500);
    expect(merge).not.toMatch(/#[0-9a-f]{3,8}\b/iu);
    expect(merge).not.toMatch(/\b(?:rgb|hsl|oklch)a?\(/u);
    const colours = [...merge.matchAll(/(?:^|[\s{;])(?:background(?:-color)?|color):\s*([^;]+);/gu)].map(([, value]) => value);
    expect(colours.length).toBeGreaterThan(8);
    const token = String.raw`var\(--[a-z-]+\)`;
    const stripes = new RegExp(String.raw`^repeating-linear-gradient\(to bottom(?:, ${token} \d+(?:px)? \d+px)+\)$`, "u");
    for (const value of colours) expect(value).toMatch(new RegExp(`^${token}$|${stripes.source}`, "u"));
  });

  it("outranks the merge package's own change bars, deleted chunks and collapsed band", () => {
    const four = (name: string) => `.${name}`.repeat(4);
    expect(merge).toContain(`${four("cm-changedLineGutter")} { background: var(--diff-insert-strong); }`);
    expect(merge).toContain(`.cm-merge-a ${four("cm-changedLineGutter")},\n${four("cm-deletedLineGutter")} { background: var(--diff-delete-strong); background: repeating-linear-gradient(to bottom, var(--diff-delete-strong) 0 2px, var(--diff-delete-line) 2px 4px); }`);
    expect(merge).toContain(`${four("cm-deletedChunk")} { background-color: var(--diff-delete-line); }`);
    expect(merge).toContain(".cm-lineNumbers .cm-insertedNumber.cm-insertedNumber { background-color: var(--diff-insert-line); color: var(--diff-insert-text); }");
    expect(merge).toContain(".cm-lineNumbers .cm-deletedNumber.cm-deletedNumber { background-color: var(--diff-delete-line); color: var(--diff-delete-text); }");
    const band = merge.slice(merge.indexOf(`${four("cm-collapsedLines")} {`));
    for (const line of [
      "height: 1.5rem;",
      "font-family: var(--font-sans);",
      "font-size: 0.6875rem;",
      "background: var(--diff-collapsed);",
      "color: var(--muted-foreground);",
    ]) {
      expect(band).toContain(line);
    }
    expect(merge).toMatch(/\.cm-collapsedLines(?:\.cm-collapsedLines){3}:hover \{\s*background: var\(--diff-collapsed-hover\);\s*color: var\(--foreground\);/u);
  });
});

describe("chat typography", () => {
  const headings = rule(".chat-markdown :is(h1, h2, h3, h4, h5, h6)");

  function heading(level: "h1" | "h2" | "h3" | "h4") {
    const own = level === "h4" ? headings : rule(`.chat-markdown ${level}`);
    const [top, , bottom] = declaration(own, "margin").split(" ");
    return { size: declaration(own, "font-size"), top, bottom };
  }

  const em = (value: string) => {
    expect(value).toMatch(/^\d+(?:\.\d+)?em$/u);
    return Number.parseFloat(value);
  };

  it("sets the reading rhythm of assistant prose", () => {
    expect(rule(".chat-markdown")).toContain("line-height: 1.625;");
    expect(rule(".chat-markdown :is(p, ul, ol, blockquote, hr),\n.chat-markdown > div,\n.chat-markdown :is(li, blockquote) > div")).toContain(
      "margin-block: 0.65rem;",
    );
    expect(headings).toContain("font-weight: 600;");
    expect(rule(".chat-markdown li + li,\n.chat-markdown li > :is(ul, ol)")).toContain("margin-top: 0.25rem;");
  });

  it("sizes and spaces headings in em, so 14px prose gets 20, 18, 16 and 14px headings and smaller prose shrinks them in step", () => {
    const sizes = { h1: 20, h2: 18, h3: 16, h4: 14 } as const;
    for (const level of ["h1", "h2", "h3", "h4"] as const) {
      const { size, top, bottom } = heading(level);
      for (const base of [14, 11]) {
        const px = em(size) * base;
        expect(px, level).toBeCloseTo((sizes[level] * base) / 14, 1);
        expect(em(top) * px, level).toBeCloseTo((20 * base) / 14, 1);
        expect(em(bottom) * px, level).toBeCloseTo((8 * base) / 14, 1);
      }
    }
    expect(styles).not.toMatch(/\.chat-markdown[^{]*\bh[1-6]\b[^{]*\{[^}]*\d(?:\.\d+)?rem/u);
  });

  it("widens the numbered-list gutter to the digits plus two once a list reaches 10 and 100 items", () => {
    expect(rule(".chat-markdown :is(ul, ol)")).toContain("padding-inline-start: 1.25rem;");
    expect(declaration(rule('.chat-markdown ol[data-digits="2"]'), "padding-inline-start")).toBe("max(1.25rem, 4ch)");
    expect(declaration(rule('.chat-markdown ol[data-digits="3"]'), "padding-inline-start")).toBe("max(1.25rem, 5ch)");
    expect(rule(".chat-markdown ol > li::marker")).toContain("font-variant-numeric: tabular-nums;");
  });

  it("numbers every level of a list in a user's message with digits, and nests letters and numerals only in replies", () => {
    expect(rule(".chat-markdown :is(ul, ol) ol")).toContain("list-style-type: lower-alpha;");
    expect(rule(".chat-markdown :is(ul, ol) :is(ul, ol) ol")).toContain("list-style-type: lower-roman;");
    const selector = '[data-message-role="user"] .chat-markdown ol';
    expect(declaration(rule(selector), "list-style-type")).toBe("decimal");
    expect(styles.indexOf(`\n${selector} {`)).toBeGreaterThan(styles.indexOf("\n.chat-markdown :is(ul, ol) :is(ul, ol) ol {"));
  });

  it("styles links, quotes, inline code and tables of assistant prose", () => {
    expect(rule(".chat-markdown a")).toContain("color: var(--color-blue-700);");
    expect(rule(".dark .chat-markdown a")).toContain("color: var(--color-blue-400);");
    expect(rule(".chat-markdown a:is(:hover, :focus-visible)")).toContain("text-decoration-style: dotted;");
    expect(rule(".chat-markdown a:focus-visible")).toContain("background-color: var(--focus);");
    const quote = rule(".chat-markdown blockquote");
    expect(quote).toContain("background-color: color-mix(in srgb, transparent 93%, currentColor);");
    expect(quote).not.toMatch(/border-(?:inline|left)/u);
    const code = rule(".chat-markdown :not(pre) > code");
    expect(code).toContain("font-size: 0.85em;");
    expect(code).toContain("background-color: color-mix(in srgb, transparent 90%, currentColor);");
    expect(code).toContain("border-radius: 0.25rem;");
    expect(rule(".chat-markdown :is(th, td)")).toContain(
      "border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);",
    );
  });

  it("never draws an outline or a ring in the chat typography", () => {
    const typography = styles.slice(styles.indexOf("\n.chat-markdown {"), styles.indexOf("@keyframes ai-shimmer {"));
    expect(typography.length).toBeGreaterThan(1000);
    expect(typography).not.toMatch(/outline|box-shadow/u);
  });

  it("never paints a tint as a solid strong colour where WebKit lacks color-mix()", () => {
    const strong = /^(?:var\(--(?:primary|ring|accent|foreground|card-foreground|popover-foreground|destructive)\)|currentColor)$/u;
    const fills = [...styles.matchAll(/(?:^|[\s;{])(background(?:-color)?|--cm-selection-default|--comment-highlight|--comment-active|--message-bubble|--surface-raised):\s*(color-mix\([^;]+);/gu)];
    expect(fills.length).toBeGreaterThan(15);
    for (const [, property, value] of fills) {
      const flat = value.replaceAll(/\s+/gu, " ").replaceAll("( ", "(");
      expect(mixFallback(flat) ?? flat, `${property}: ${value}`).not.toMatch(strong);
    }
  });

  it("never fills prose with the text colour where WebKit lacks color-mix()", () => {
    const typography = styles.slice(styles.indexOf("\n.chat-markdown {"), styles.indexOf("@keyframes ai-shimmer {"));
    const fills = [...typography.matchAll(/(?:^|[\s;{])background(?:-color)?:\s*([^;]+);/gu)].map(([, value]) => value.trim());
    expect(fills.length).toBeGreaterThan(1);
    for (const fill of fills) expect(mixFallback(fill) ?? fill).not.toMatch(/currentColor|--foreground|--card-foreground/u);
    expect(mixFallback(declaration(rule(".chat-markdown :not(pre) > code"), "background-color"))).toBe("transparent");
  });

  it("keeps the selection, links, inline code and pills readable on the primary user bubble in both themes", () => {
    const selection = rule("[data-message-bubble] ::selection");
    expect(declaration(selection, "background-color")).toBe("var(--message-bubble-foreground)");
    expect(declaration(selection, "color")).toBe("var(--message-bubble)");

    const link = rule("[data-message-bubble] .chat-markdown a:not(:focus-visible)");
    expect(declaration(link, "color")).toBe("inherit");
    expect(declaration(link, "text-decoration-line")).toBe("underline");
    const focusedLink = rule("[data-message-bubble] .chat-markdown a:focus-visible");
    expect(declaration(focusedLink, "background-color")).toBe("var(--message-bubble-foreground)");
    expect(declaration(focusedLink, "color")).toBe("var(--message-bubble)");

    const code = rule("[data-message-bubble] .chat-markdown :not(pre) > code");
    expect(mixFallback(declaration(code, "background-color"))).toBe("transparent");

    const pills = rule(
      '[data-message-bubble] :is([data-token="skill"], [data-token="mention"][class], [data-token="mention"] button):not(:focus-visible)',
    );
    expect(declaration(pills, "color")).toBe("inherit");
    expect(mixFallback(declaration(pills, "background-color"))).toBe("transparent");
    expect(mixFallback(declaration(pills, "border-color"))).toBe("transparent");
  });
});

describe("edge fades", () => {
  const masked = rule(".vertical-fade:is([data-overflow-top], [data-overflow-bottom])");

  function alpha(hex: string): number {
    const digits = hex.slice(1);
    if (digits.length === 3) return 1;
    if (digits.length === 4) return Number.parseInt(digits[3].repeat(2), 16) / 255;
    return digits.length === 8 ? Number.parseInt(digits.slice(6), 16) / 255 : 1;
  }

  it("fades a sideways strip only past an edge it can scroll to, over 1.5rem, and scrolls items clear of the fade", () => {
    expect(declaration(rule(".sideways-fade"), "scroll-padding-inline")).toBe("1.5rem");
    expect(declaration(rule(".sideways-fade[data-overflow-start]"), "--fade-start")).toBe("1.5rem");
    expect(declaration(rule(".sideways-fade[data-overflow-end]"), "--fade-end")).toBe("1.5rem");
    const mask = declaration(rule(".sideways-fade:is([data-overflow-start], [data-overflow-end])"), "mask-image");
    expect(mask.replaceAll(/\s+/gu, " ")).toBe(
      "linear-gradient( to right, transparent, #000 var(--fade-start, 0px), #000 calc(100% - var(--fade-end, 0px)), transparent )",
    );
  });

  it("fades a vertical scroller only past an edge it can scroll to, over 1.5rem", () => {
    expect(declaration(rule(".vertical-fade[data-overflow-top]"), "--fade-top")).toBe("1.5rem");
    expect(declaration(rule(".vertical-fade[data-overflow-bottom]"), "--fade-bottom")).toBe("1.5rem");
    expect(rule(".vertical-fade")).toBe("");
  });

  it("grades the fade in and out and leaves the 8px scrollbar lane sharp", () => {
    const mask = declaration(masked, "mask");
    expect(mask).toMatch(
      /\) 0 0 \/ calc\(100% - 8px\) 100% no-repeat,\s*linear-gradient\(#000, #000\) 100% 0 \/ 8px 100% no-repeat$/u,
    );
    const alphas = [...mask.matchAll(/#[0-9a-f]{3,8}\b/giu)].slice(0, -2).map(([hex]) => alpha(hex));
    expect(alphas).toHaveLength(14);
    const rise = alphas.slice(0, 7);
    expect(rise[0]).toBe(0);
    expect(rise.at(-1)).toBe(1);
    for (let index = 1; index < rise.length; index += 1) expect(rise[index]).toBeGreaterThan(rise[index - 1]);
    expect(alphas.slice(7)).toEqual([...rise].reverse());
    expect(mask).toContain("#000 var(--fade-top, 0px),");
    expect(mask).toContain("#000 calc(100% - var(--fade-bottom, 0px)),");
  });
});
