import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const [source, frequency] = process.argv.slice(2);
if (!source || !frequency) {
  console.error("usage: node scripts/build-thesaurus.mjs <moby thesaurus.txt> <words by frequency.txt>");
  process.exit(2);
}

const TARGET = fileURLToPath(new URL("../src-tauri/resources/thesaurus-en.gz", import.meta.url));
const SHOWN = 14;
const PLAIN_WORD = /^[a-z][a-z'-]*$/;

const rows = readFileSync(source, "utf8").split(/\r?\n/);
const synonyms = new Map();
for (const row of rows) {
  const [head, ...rest] = row.split(",").map((word) => word.trim()).filter(Boolean);
  if (head && rest.length > 0) synonyms.set(head, new Set(rest));
}
const rank = new Map(readFileSync(frequency, "utf8").split(/\r?\n/).filter(Boolean).map((word, index) => [word, index]));

function commonness(word) {
  const place = rank.get(word);
  if (place === undefined) return word.includes(" ") ? 0.45 : 0.55;
  if (place < 4000) return 1.5;
  return place < 9000 ? 1.3 : 1.05;
}

const PHONETIC = "alveolar";
const phonetic = synonyms.get(PHONETIC) ?? new Set();

function mostlyPhonetic(word) {
  if (word !== PHONETIC && !phonetic.has(word)) return false;
  const own = synonyms.get(word) ?? new Set();
  let shared = 0;
  for (const other of own) if (phonetic.has(other)) shared += 1;
  return shared > own.size / 2;
}

function best(word) {
  const own = synonyms.get(word);
  const speech = mostlyPhonetic(word);
  const scored = [];
  for (const other of own) {
    const theirs = synonyms.get(other);
    if (other === word || !theirs || (!speech && mostlyPhonetic(other))) continue;
    let shared = 0;
    for (const candidate of own) if (theirs.has(candidate)) shared += 1;
    const jaccard = shared / (own.size + theirs.size - shared);
    const cosine = shared / Math.sqrt(own.size * theirs.size);
    const mutual = theirs.has(word) ? 1.4 : 0.8;
    scored.push([(0.6 * jaccard + (0.4 * cosine * shared) / own.size) * mutual * commonness(other), other]);
  }
  scored.sort((left, right) => right[0] - left[0] || (left[1] < right[1] ? -1 : 1));
  return scored.slice(0, SHOWN).map(([, other]) => other);
}

const endsInSound = (word) => /(?:s|x|z|ch|sh)$/.test(word);
const doubled = (word) => (/[^aeiou][aeiou][bdgklmnprt]$/.test(word) ? `${word}${word.at(-1)}` : word);
const FORMS = [
  (word) => (/[^aeiou]y$/.test(word) ? [`${word.slice(0, -1)}ies`] : [`${word}${endsInSound(word) ? "es" : "s"}`]),
  (word) =>
    word.endsWith("e") ? [`${word}d`]
    : /[^aeiou]y$/.test(word) ? [`${word.slice(0, -1)}ied`]
    : [`${doubled(word)}ed`, `${word}ed`],
  (word) => (/[^e]e$/.test(word) ? [`${word.slice(0, -1)}ing`] : [`${doubled(word)}ing`, `${word}ing`]),
];
const formOf = (word, form) => FORMS[form](word).find((candidate) => rank.has(candidate));

const entries = new Map();
for (const head of synonyms.keys()) {
  if (!rank.has(head) || !PLAIN_WORD.test(head)) continue;
  const words = best(head);
  if (words.length > 0) entries.set(head, words);
}
for (const [head, words] of [...entries]) {
  FORMS.forEach((_, form) => {
    const inflected = formOf(head, form);
    if (!inflected || synonyms.has(inflected) || entries.has(inflected)) return;
    const same = words.filter((word) => PLAIN_WORD.test(word)).map((word) => formOf(word, form));
    const found = [...new Set(same.filter(Boolean))];
    if (found.length > 1) entries.set(inflected, found);
  });
}

const text = [...entries]
  .sort(([left], [right]) => (left < right ? -1 : 1))
  .map(([head, words]) => `${head}:${words.join(",")}\n`)
  .join("");
const packed = gzipSync(text, { level: 9 });
writeFileSync(TARGET, packed);
console.log(`${entries.size} words, ${text.length} bytes, ${packed.length} bytes packed`);
