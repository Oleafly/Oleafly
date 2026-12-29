import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildTar, listNames, PACK, parseIndex, planRanges } from "./fetch-tex-starter.mjs";

const lines = async (path) => listNames(await readFile(new URL(path, import.meta.url), "utf8"));

test("a list checked out with Windows line ends names the same files", () => {
  assert.deepEqual(listNames("8r.enc\r\na.sty\r\n"), ["8r.enc", "a.sty"]);
  assert.deepEqual(listNames("8r.enc\na.sty\n"), ["8r.enc", "a.sty"]);
});

test("the bundle index gives each file its place", () => {
  assert.deepEqual([...parseIndex("a.sty 512 6\nb.sty 1536 41\n").values()], [
    { name: "a.sty", offset: 512, length: 6 },
    { name: "b.sty", offset: 1536, length: 41 },
  ]);
});

test("neighbouring files share one request and distant ones do not", () => {
  const [a, b, c] = [
    { name: "a", offset: 0, length: 10 },
    { name: "b", offset: 20, length: 10 },
    { name: "c", offset: 1000, length: 5 },
  ];
  assert.deepEqual(planRanges([c, b, a], 100), [
    { start: 0, end: 30, entries: [a, b] },
    { start: 1000, end: 1005, entries: [c] },
  ]);
});

test("tar reads the archive back", async () => {
  const folder = await mkdtemp(join(tmpdir(), "tex-starter-"));
  try {
    const archive = join(folder, "pack.tar");
    await writeFile(archive, buildTar([["SHA256SUM", Buffer.from("abc")], ["files/a.sty", Buffer.alloc(600, "x")]]));
    execFileSync("tar", ["-xf", "pack.tar"], { cwd: folder });
    assert.equal(await readFile(join(folder, "SHA256SUM"), "utf8"), "abc");
    assert.equal(await readFile(join(folder, "files/a.sty"), "utf8"), "x".repeat(600));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a name too long for the archive is refused", () => {
  assert.throws(() => buildTar([["n".repeat(101), Buffer.alloc(0)]]), /too long/u);
});

test("the pack holds every file Tectonic would fetch up front", async () => {
  const pack = new Set(await lines("./tex-starter/files.txt"));
  const prefetch = await lines("../crates/oleafly-core/resources/tectonic-prefetch.txt");
  assert.deepEqual(
    prefetch.filter((name) => !pack.has(name)),
    [],
  );
});

test("the installers carry the pack where the app looks for it", async () => {
  const config = JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const rust = await readFile(new URL("../src-tauri/src/tex_starter.rs", import.meta.url), "utf8");
  assert.equal(config.bundle.resources["resources/tex-starter/"], "resources/tex-starter/");
  assert.match(rust, /"resources\/tex-starter\/tex-starter\.tar\.zst"/u);
  assert.ok(PACK.replaceAll("\\", "/").endsWith("src-tauri/resources/tex-starter/tex-starter.tar.zst"));
});
