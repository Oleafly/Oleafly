#!/usr/bin/env node

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { constants, gunzipSync, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { bundleFiles } from "./check-mirror-files.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIST = join(ROOT, "scripts/tex-starter/files.txt");
const BUNDLE_SOURCE = join(ROOT, "crates/oleafly-core/src/engine_spec.rs");
const UPSTREAM_URL = /pub const TEX_BUNDLE_UPSTREAM_URL: &str =\s*"([^"]+)";/u;
export const PACK = join(ROOT, "src-tauri/resources/tex-starter/tex-starter.tar.zst");
const TAR_SHA256 = "afa0bd8b6d86985c87277daaebb75b2593c0e72d9bac024b538787ad8e738b4a";
const DIGEST_NAME = "SHA256SUM";
const TAR_BLOCK = 512;
const MAX_GAP = 64 * 1024;
const CONCURRENCY = 16;
const ATTEMPTS = 4;
const TIMEOUT_MS = 60_000;

export const listNames = (text) => text.split(/\r?\n/u).filter(Boolean);

export function parseIndex(text) {
  const files = new Map();
  for (const line of text.split("\n")) {
    const [name, offset, length] = line.split(" ");
    if (length !== undefined) files.set(name, { name, offset: Number(offset), length: Number(length) });
  }
  return files;
}

export function planRanges(entries, maxGap = MAX_GAP) {
  const ranges = [];
  for (const entry of [...entries].sort((a, b) => a.offset - b.offset)) {
    const end = entry.offset + entry.length;
    const last = ranges.at(-1);
    if (last && entry.offset - last.end <= maxGap) {
      last.end = Math.max(last.end, end);
      last.entries.push(entry);
    } else {
      ranges.push({ start: entry.offset, end, entries: [entry] });
    }
  }
  return ranges;
}

function tarHeader(name, size) {
  if (Buffer.byteLength(name) > 100) throw new Error(`${name} is too long for a tar header`);
  const header = Buffer.alloc(TAR_BLOCK);
  const octal = (value, offset, width) => header.write(value.toString(8).padStart(width - 1, "0"), offset);
  header.write(name, 0);
  octal(0o644, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(0, 136, 12);
  header.write("        0", 148);
  header.write("ustar\0" + "00", 257);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148);
  return header;
}

export function buildTar(files) {
  const blocks = files.flatMap(([name, content]) => [
    tarHeader(name, content.length),
    content,
    Buffer.alloc((TAR_BLOCK - (content.length % TAR_BLOCK)) % TAR_BLOCK),
  ]);
  return Buffer.concat([...blocks, Buffer.alloc(TAR_BLOCK * 2)]);
}

async function fetchBytes(url, range) {
  let failure;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, 1000 * 2 ** attempt));
    try {
      const headers = range ? { Range: `bytes=${range.start}-${range.end - 1}` } : {};
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const expected = range ? 206 : 200;
      if (response.status !== expected) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (range && bytes.length !== range.end - range.start) throw new Error(`got ${bytes.length} bytes`);
      return bytes;
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(`${url}: ${failure.message}`);
}

async function fetchFiles(bundleUrl, index, names) {
  const entries = names.map((name) => {
    const entry = index.get(name);
    if (!entry) throw new Error(`the TeX bundle has no ${name}`);
    return entry;
  });
  const ranges = planRanges(entries);
  const contents = new Map();
  let next = 0;
  const worker = async () => {
    while (next < ranges.length) {
      const range = ranges[next];
      next += 1;
      const bytes = await fetchBytes(bundleUrl, range);
      for (const { name, offset, length } of range.entries) {
        contents.set(name, bytes.subarray(offset - range.start, offset - range.start + length));
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return contents;
}

async function buildFrom(bundleUrl, names) {
  const indexBytes = gunzipSync(await fetchBytes(`${bundleUrl}.index.gz`));
  const contents = await fetchFiles(bundleUrl, parseIndex(indexBytes.toString("utf8")), [DIGEST_NAME, ...names]);
  return buildTar([
    [DIGEST_NAME, contents.get(DIGEST_NAME)],
    ["index", indexBytes],
    ...names.map((name) => [`files/${name}`, contents.get(name)]),
  ]);
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function packIsCurrent() {
  try {
    return sha256(zstdDecompressSync(await readFile(PACK))) === TAR_SHA256;
  } catch {
    return false;
  }
}

async function main() {
  if (await packIsCurrent()) {
    console.log(`✓ ${PACK}`);
    return;
  }
  const names = listNames(await readFile(LIST, "utf8"));
  const source = await readFile(BUNDLE_SOURCE, "utf8");
  const origins = [bundleFiles(source)[0].url, UPSTREAM_URL.exec(source)[1]];
  const failures = [];
  for (const origin of origins) {
    try {
      const tar = await buildFrom(origin, names);
      const actual = sha256(tar);
      if (actual !== TAR_SHA256) throw new Error(`the tar's SHA-256 is ${actual}, expected ${TAR_SHA256}`);
      const packed = zstdCompressSync(tar, {
        params: {
          [constants.ZSTD_c_compressionLevel]: 19,
          [constants.ZSTD_c_checksumFlag]: 1,
        },
        pledgedSrcSize: tar.length,
      });
      await mkdir(dirname(PACK), { recursive: true });
      await writeFile(`${PACK}.tmp`, packed);
      await rename(`${PACK}.tmp`, PACK);
      console.log(`✓ ${PACK} (${names.length} files, ${(packed.length / 1e6).toFixed(1)} MB)`);
      return;
    } catch (error) {
      failures.push(`${origin}: ${error.message}`);
    }
  }
  throw new Error(failures.join("\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await main();
  } catch (error) {
    console.error(`could not build the TeX starter pack\n${error.message}`);
    process.exitCode = 1;
  }
}
