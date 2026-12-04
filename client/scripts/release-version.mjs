// Computes the next client version from git tags and writes it into package.json, tauri.conf.json and Cargo.toml.
// Usage: node scripts/release-version.mjs [patch|minor|major] [--dry-run] [--updater]   (see docs/CLIENT_RELEASE.md)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const files = {
  pkg: path.join(rootDir, 'package.json'),
  tauri: path.join(rootDir, 'src-tauri', 'tauri.conf.json'),
  cargo: path.join(rootDir, 'src-tauri', 'Cargo.toml'),
};

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const TAG = /^client-v(\d+\.\d+\.\d+)$/;

export function parse(v) {
  const m = SEMVER.exec(String(v).trim().replace(/^v/, ''));
  if (!m) throw new Error(`Invalid version: ${v}`);
  return m.slice(1).map(Number);
}

export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

export function bump(v, level) {
  const [ma, mi, pa] = parse(v);
  if (level === 'major') return `${ma + 1}.0.0`;
  if (level === 'minor') return `${ma}.${mi + 1}.0`;
  return `${ma}.${mi}.${pa + 1}`;
}

// only exact `client-vX.Y.Z` tags count: the old `client-v0.1.1-<sha>` tags are ignored
export function latestTag(tags) {
  return tags
    .map((t) => TAG.exec(t.trim())?.[1])
    .filter(Boolean)
    .sort(compare)
    .pop() ?? null;
}

export function nextVersion({ tags, current, level = 'patch', headTags = [] }) {
  const onHead = latestTag(headTags);
  if (onHead) return onHead;
  const latest = latestTag(tags);
  if (!latest) return current;
  const bumped = bump(latest, level);
  return compare(current, bumped) > 0 ? current : bumped;
}

function git(...args) {
  return execFileSync('git', args, { cwd: rootDir, encoding: 'utf8' }).split('\n').filter(Boolean);
}

function replaceKeepingEol(file, fn) {
  const raw = fs.readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const out = fn(raw.replace(/\r\n/g, '\n')).replace(/\n/g, eol);
  fs.writeFileSync(file, out);
}

export function writeVersion(version, { updater = false } = {}) {
  for (const file of [files.pkg, files.tauri]) {
    replaceKeepingEol(file, (text) => {
      const json = JSON.parse(text);
      json.version = version;
      // CI only: signed .sig files for latest.json; local builds stay possible without the private key
      if (updater && file === files.tauri) json.bundle = { ...json.bundle, createUpdaterArtifacts: true };
      return JSON.stringify(json, null, 2) + '\n';
    });
  }
  replaceKeepingEol(files.cargo, (text) => {
    const re = /(\[package\][^[]*?\nversion\s*=\s*")[^"]*(")/;
    if (!re.test(text)) throw new Error('No [package] version in Cargo.toml');
    return text.replace(re, `$1${version}$2`);
  });
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const updater = args.includes('--updater');
  const level = args.find((a) => !a.startsWith('--')) || 'patch';
  if (!['patch', 'minor', 'major'].includes(level)) throw new Error(`Unknown bump level: ${level}`);

  const current = JSON.parse(fs.readFileSync(files.pkg, 'utf8')).version;
  const tags = git('tag', '--list', 'client-v*');
  const version = nextVersion({
    tags,
    headTags: git('tag', '--points-at', 'HEAD', '--list', 'client-v*'),
    current,
    level,
  });

  if (!dryRun) writeVersion(version, { updater });
  const previous = latestTag(tags.filter((t) => t.trim() !== `client-v${version}`));
  console.log(`client version: ${current} -> ${version} (${level}${dryRun ? ', dry run' : ''})`);

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ntag=client-v${version}\nprevious=${previous ? `client-v${previous}` : ''}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
