import assert from 'node:assert/strict';
import { test } from 'node:test';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { bench } from './help.ts';
import { folderName, isInside, memoryRoot, replaceFolder, shortScratchpadName } from '../src/core/paths.ts';

test('folder names match what Claude Code 2.1.355 created', () => {
  assert.equal(folderName('/home/anna/www/photos.example.it'), '-home-anna-www-photos-example-it');
  assert.equal(folderName('/w/My App (v2).é_ü'), '-w-My-App--v2-----');
  assert.equal(folderName('C:\\Users\\Anna\\app'), 'C--Users-Anna-app');
  assert.equal(folderName('/w/cafe\u0301'), folderName('/w/caf\u00e9'), 'both ways of writing é give one name');
});

test('names over 200 characters are cut and end in a hash', () => {
  const name = folderName(`/tmp/${'very-long-directory-name-'.repeat(9)}`);
  assert.match(name, /^.{200}-[0-9a-z]+$/);
  assert.notEqual(name, folderName(`/tmp/${'very-long-directory-name-'.repeat(9)}x`));
});

test('the short scratchpad number comes from the session id', () => {
  // Recorded from a real session on Claude Code 2.1.334.
  assert.equal(shortScratchpadName('06cd02e1-9670-4718-9e46-6f5c107c2783'), '576623539200');
  assert.equal(shortScratchpadName('92f94f06-57d3-4f4f-af8a-bf6f8eb90288'), '800560778842');
});

test('a folder is only replaced where it is really that folder', () => {
  const { text, count } = replaceFolder('/code/app/x, /code/app-api, /code/app.bak, /old/code/app and /code/app.', '/code/app', '/new');
  assert.equal(text, '/new/x, /code/app-api, /code/app.bak, /old/code/app and /new.');
  assert.equal(count, 2);
});

test('a new name that begins with the old one is only put where it isn’t yet', () => {
  const twice = (text: string, from: string, to: string): string => replaceFolder(replaceFolder(text, from, to).text, from, to).text;
  assert.equal(twice('/code/app/x and /code/app copy/y, /code/app copy2 and /code/app', '/code/app', '/code/app copy'), '/code/app copy/x and /code/app copy/y, /code/app copy copy2 and /code/app copy');
  assert.equal(twice('/code/app/x', '/code/app', '/code/app (2)'), '/code/app (2)/x');
  assert.equal(twice('C:\\code\\app\\x c:/code/app (2)/y /c/code/app/z "C:\\\\code\\\\app"', 'C:\\code\\app', 'C:\\code\\App (2)'), 'C:\\code\\App (2)\\x c:/code/app (2)/y /c/code/App (2)/z "C:\\\\code\\\\App (2)"');
});

test('only two dots alone lead out of a folder', () => {
  for (const [child, inside] of [['..draft', true], ['...', true], ['..more/x', true], ['a/../b', true], ['..', false], ['../c', false], ['a/../../c', false]] as const) assert.equal(isInside(path.join('/a', 'b') + path.sep + child, path.join('/a', 'b')), inside, child);
});

test('memory belongs to the repository, also from a sub-folder or a worktree', async (t) => {
  const { root } = await bench(t);
  const repo = path.join(root, 'repo');
  await fsp.mkdir(path.join(repo, '.git', 'worktrees', 'side'), { recursive: true });
  await fsp.mkdir(path.join(repo, 'a', 'b'), { recursive: true });
  await fsp.mkdir(path.join(root, 'side'));
  await fsp.writeFile(path.join(root, 'side', '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'side')}\n`);
  assert.equal(memoryRoot(path.join(repo, 'a', 'b')), repo);
  assert.equal(memoryRoot(path.join(root, 'side')), repo);
  assert.equal(memoryRoot(path.join(root, 'home')), path.join(root, 'home'));
});
