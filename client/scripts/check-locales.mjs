#!/usr/bin/env node
// Fails when src/locales/vi and src/locales/en do not hold the same files and the same keys, or a key is defined twice.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "locales");
const langs = ["vi", "en"];
const problems = [];
const all = {};

for (const lang of langs) {
  all[lang] = {};
  for (const file of readdirSync(join(root, lang)).filter((f) => f.endsWith(".json"))) {
    all[lang][file] = Object.keys(JSON.parse(readFileSync(join(root, lang, file), "utf8")));
  }
}

for (const lang of langs) {
  const other = langs.find((l) => l !== lang);
  for (const [file, keys] of Object.entries(all[lang])) {
    if (!all[other][file]) {
      problems.push(`${lang}/${file} has no ${other}/${file}`);
      continue;
    }
    const missing = keys.filter((k) => !all[other][file].includes(k));
    if (missing.length) problems.push(`${other}/${file} is missing: ${missing.join(", ")}`);
  }
  // files are merged into one dictionary: the same key in two files silently overrides
  const seen = new Map();
  for (const [file, keys] of Object.entries(all[lang])) {
    for (const k of keys) {
      if (seen.has(k)) problems.push(`${lang}: "${k}" is in both ${seen.get(k)} and ${file}`);
      seen.set(k, file);
    }
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`locales ok: ${Object.values(all.vi).reduce((n, k) => n + k.length, 0)} keys in ${langs.join(", ")}`);
