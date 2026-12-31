import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error A script without types.
import { named, nextVersion, section } from '../scripts/release.mjs';

const changelog = '# Changes\n\nNew things go under `## Next`.\n\n## Next\n\n- Faster\n- Prettier\n\n## 1.0.0\n\nThe first.\n';

test('a version gets the next number, and never an older one', () => {
  assert.equal(nextVersion('1.0.9', 'patch'), '1.0.10');
  assert.equal(nextVersion('1.4.9', 'minor'), '1.5.0');
  assert.equal(nextVersion('1.4.9', 'major'), '2.0.0');
  assert.equal(nextVersion('1.4.9', '1.10.0'), '1.10.0');
  assert.equal(nextVersion('1.0.0', '1.0.0'), '1.0.0');
  assert.throws(() => nextVersion('1.10.0', '1.9.0'), /older/);
  assert.throws(() => nextVersion('1.0.0', '1.1'), /no version/);
});

test('what is under Next becomes the version, and nothing goes out without a word about it', () => {
  const next = named(changelog, '1.1.0');
  assert.equal(section(next, '1.1.0'), '- Faster\n- Prettier');
  assert.equal(section(next, 'Next'), null);
  assert.equal(section(next, '1.0.0'), 'The first.');
  assert.match(next, /under `## Next`/, 'the words above stay');
  assert.equal(named(changelog, '1.0.0'), changelog, 'it has its own already');
  assert.throws(() => named(next, '1.2.0'), /says nothing about 1.2.0/);
});
