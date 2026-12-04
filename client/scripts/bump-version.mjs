// Manual bump (only needed to force a version; CI computes the next one from tags, see docs/CLIENT_RELEASE.md).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bump, compare, parse, writeVersion } from './release-version.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
const current = pkg.version;
const arg = process.argv[2] || 'patch';

const next = ['patch', 'minor', 'major'].includes(arg) ? bump(current, arg) : parse(arg).join('.');
if (compare(next, current) <= 0) console.warn(`Warning: ${next} is not higher than ${current}; CI will release the next patch after the latest tag instead.`);

writeVersion(next);

console.log(`Client version ${current} -> ${next} (package.json, tauri.conf.json, Cargo.toml)`);
console.log(`Commit and merge into main to release it:`);
console.log(`  git commit -am "chore(client): v${next}"`);
