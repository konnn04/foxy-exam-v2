// Run: node scripts/release-version.test.mjs
import assert from 'node:assert/strict';
import { nextVersion, latestTag, compare } from './release-version.mjs';

const old = ['client-v0.1.0', 'client-v0.1.0-dd48e9c', 'client-v0.1.1', 'client-v0.1.1-d272de4'];

assert.equal(latestTag(old), '0.1.1');
assert.equal(latestTag(['client-v0.1.9', 'client-v0.1.10']), '0.1.10');
assert.equal(compare('0.1.10', '0.1.9') > 0, true);

assert.equal(nextVersion({ tags: old, current: '0.1.1' }), '0.1.2');
assert.equal(nextVersion({ tags: old, current: '0.1.1', level: 'minor' }), '0.2.0');
assert.equal(nextVersion({ tags: old, current: '0.1.1', level: 'major' }), '1.0.0');
assert.equal(nextVersion({ tags: old, current: '0.5.0' }), '0.5.0');
assert.equal(nextVersion({ tags: old, current: '0.1.2' }), '0.1.2');
assert.equal(nextVersion({ tags: [], current: '0.1.1' }), '0.1.1');
assert.equal(nextVersion({ tags: [...old, 'client-v0.1.2'], current: '0.1.1', headTags: ['client-v0.1.2'] }), '0.1.2');

console.log('release-version: ok');
