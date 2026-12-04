#!/usr/bin/env node
// Copies the API message catalog shared/i18n/api/*.json into server/lang/<locale>/api.json.
//   node scripts/sync-i18n.mjs          write the copies
//   node scripts/sync-i18n.mjs --check  exit 1 when a copy differs from shared/ or the locales have different keys
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const server = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(server, "..", "shared", "i18n", "api");
const check = process.argv.includes("--check");

const locales = readdirSync(source).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
const keys = Object.fromEntries(locales.map((l) => [l, Object.keys(JSON.parse(readFileSync(join(source, `${l}.json`), "utf8")))]));
let failed = false;

for (const l of locales) {
  for (const other of locales) {
    const missing = keys[other].filter((k) => !keys[l].includes(k));
    if (missing.length) {
      console.error(`shared/i18n/api/${l}.json is missing keys present in ${other}.json: ${missing.join(", ")}`);
      failed = true;
    }
  }
}

for (const l of locales) {
  const lf = (s) => s.replace(/\r\n/g, "\n");
  const from = lf(readFileSync(join(source, `${l}.json`), "utf8"));
  const to = join(server, "lang", l, "api.json");
  const current = existsSync(to) ? lf(readFileSync(to, "utf8")) : null;
  if (current === from) continue;
  if (check) {
    console.error(`server/lang/${l}/api.json differs from shared/i18n/api/${l}.json: run node scripts/sync-i18n.mjs`);
    failed = true;
  } else {
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, from);
    console.log(`wrote server/lang/${l}/api.json`);
  }
}

process.exit(failed ? 1 : 0);
