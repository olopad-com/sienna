import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Place, ScratchFile } from '../src/core/types.ts';
import { behindOf } from '../src/ui/files/behind.ts';
import { beingWritten, captionOf, exactly, keyOf, lasting, parentOf, sameFiles, sorted, splitName, typeOf, type Column } from '../src/ui/files/names.ts';
import { countFiles, weigh } from '../src/shared/sorts.ts';
import { fitScale, held, otherScale, zoomed } from '../src/ui/files/zoom.ts';

const file = (over: Partial<ScratchFile>): ScratchFile => ({ kind: 'file', projectId: 'p', sessionId: 's', area: 'scratchpad', file: 'a.log', path: '/tmp/a.log', bytes: 1, modified: 1, look: 'text', title: null, bundle: null, link: null, ...over }) as ScratchFile;

test('a long name keeps its ending', () => {
  assert.deepEqual(splitName('notes.md'), ['notes.md', '']);
  const [start, end] = splitName('tide-tables-of-the-harbour-office.csv');
  assert.equal(start + end, 'tide-tables-of-the-harbour-office.csv');
  assert.ok(end.endsWith('.csv') && end.length === 9);
  // The end does not begin in the middle of a sign.
  const [before, after] = splitName('waves-waves-\u{1F30A}12345.md');
  assert.equal(before + after, 'waves-waves-\u{1F30A}12345.md');
  assert.ok(!/^[\udc00-\udfff]/.test(after));
  assert.deepEqual([captionOf('whole-page.png', 72), captionOf('screenshot-0012.png', 72), captionOf('whole-page.png', 300)], [{ text: 'whole-page', keep: 0 }, { text: 'screenshot-0012', keep: 4 }, { text: 'whole-page.png' }]);
  assert.deepEqual(['12345678.png', '20260314.png', 'p-0010.png', 'p-01.png', 'whole-page.png'].map((one) => captionOf(one, 46).text), ['…678', '…314', '…010', 'p-01', 'whole-page'], 'what is left out is seen to be');
  assert.deepEqual(splitName('whole-page', 0), ['whole-page', ''], 'its start stays together');
  assert.deepEqual(splitName('جدول-المد-والجزر-للميناء.csv'), ['جدول-المد-والجزر-للميناء.csv', ''], 'two parts would change places');
});

test('goes up one level at a time, to all projects', () => {
  let at: Place | null = { projectId: 'p', sessionId: 's', area: 'output', folder: 'a/b' };
  const way: string[] = [];
  while (at) {
    way.push(`${typeOf(at)} ${at.folder}`.trim());
    assert.deepEqual(JSON.parse(keyOf(at)), at);
    at = parentOf(at);
  }
  assert.deepEqual(way, ['folder a/b', 'folder a', 'output', 'session', 'project', 'top']);
});

test('folders stay first, but not where the question is what goes next', () => {
  const row = (name: string, rank: number, bytes: number, modified: number, due: number | null): Parameters<typeof sorted>[0][number] => ({ name, rank, bytes, modified, due, word: name.split('.').at(-1)! });
  const rows = [row('b.log', 3, 5, 1, null), row('hour-10.svg', 3, 9, 3, 7), row('hour-9.svg', 3, 9, 2, 8), row('frames', 2, 1, 9, null), row('check', 2, 40, 1, 9)];
  const names = (by: Column, down: boolean): string[] => sorted(rows, { by, down }).map((one) => one.name);
  assert.deepEqual(names('name', false), ['check', 'frames', 'b.log', 'hour-9.svg', 'hour-10.svg']);
  assert.deepEqual(names('name', true), ['frames', 'check', 'hour-10.svg', 'hour-9.svg', 'b.log']);
  assert.deepEqual(names('size', true), ['check', 'frames', 'hour-9.svg', 'hour-10.svg', 'b.log']);
  assert.deepEqual(names('changed', true), ['frames', 'check', 'hour-10.svg', 'hour-9.svg', 'b.log']);
  assert.deepEqual(names('expires', false), ['hour-10.svg', 'hour-9.svg', 'check', 'frames', 'b.log']);
  assert.deepEqual(names('expires', true), ['check', 'hour-9.svg', 'hour-10.svg', 'frames', 'b.log'], 'what has no date stays last');
});

test('says when and how long in the words of a person', () => {
  const at = new Date();
  at.setHours(9, 5, 0, 0);
  assert.equal(exactly(at.getTime()), 'Today, 09:05');
  assert.equal(exactly(at.getTime() - 86_400_000), 'Yesterday, 09:05');
  assert.match(exactly(new Date(2024, 2, 13, 17, 41).getTime()), /^13 Mar 2024, 17:41$/);
  assert.equal(exactly(0), '');
  assert.deepEqual([0.4, 42, 725, 3729].map(lasting), ['0:00', '0:42', '12:05', '1:02:09']);
});

test('only a log that changed a moment ago is being written', () => {
  const now = 1_000_000_000;
  assert.ok(beingWritten(file({ modified: now - 5000 }), now));
  assert.ok(!beingWritten(file({ modified: now - 200_000 }), now));
  assert.ok(!beingWritten(file({ file: 'a.md', look: 'markdown', modified: now }), now));
  assert.ok(!beingWritten(file({ link: '/elsewhere', modified: now }), now));
});

test('knows whether anything changed', () => {
  assert.ok(sameFiles([file({})], [file({})]));
  assert.ok(!sameFiles([file({})], [file({ bytes: 2 })]));
  assert.ok(!sameFiles([file({})], []));
});

test('weighs a folder by sorts, the heaviest first', () => {
  const files = [file({ bytes: 10 }), file({ file: 'b.log', bytes: 5 }), file({ file: 'node_modules', bundle: { files: 9 }, bytes: 99 }), file({ file: 'a.png', look: 'image', bytes: 20 }), file({ file: 'empty.ts', bytes: 0 })];
  assert.deepEqual(weigh(files), [{ sort: 'packages', bytes: 99 }, { sort: 'media', bytes: 20 }, { sort: 'log', bytes: 15 }]);
});

test('a folder of packages counts for all that are in it', () => {
  assert.equal(countFiles([file({}), file({ file: 'node_modules', bundle: { files: 9 } }), file({ file: 'check/node_modules', bundle: { files: 0 } })]), 10);
});

test('a see-through picture lies on what makes it stand out', () => {
  const picture = (...signs: [r: number, g: number, b: number, a: number][]): Uint8ClampedArray => new Uint8ClampedArray(Array.from({ length: 1024 }, (_, i) => signs[i % signs.length]!).flat());
  assert.equal(behindOf(picture([20, 20, 20, 255], [0, 0, 0, 0])), 'light');
  assert.equal(behindOf(picture([250, 250, 250, 255], [0, 0, 0, 0])), 'dark');
  assert.equal(behindOf(picture([250, 250, 250, 255])), null);
});

const room = { width: 1000, height: 600 };
test('a picture is shown whole, and only a drawing is blown up', () => {
  assert.equal(fitScale({ width: 2000, height: 600 }, room, false), 0.5);
  assert.equal(fitScale({ width: 100, height: 100 }, room, false), 1);
  assert.equal(fitScale({ width: 100, height: 100 }, room, true), 6);
  assert.equal(otherScale({ width: 2000, height: 600 }, room, 0.5), 1);
  assert.equal(otherScale({ width: 100, height: 100 }, room, 1), 6);
});

test('zooming keeps what is under the pointer there, and leaves no gap', () => {
  const picture = { width: 2000, height: 1200 };
  const start = held({ scale: 0.5, x: 0, y: 0 }, picture, room);
  assert.deepEqual(start, { scale: 0.5, x: 0, y: 0 });
  const at = { x: 300, y: 200 };
  const near = zoomed(start, 1, at, picture, room, 0.5);
  assert.deepEqual([(at.x - near.x) / near.scale, (at.y - near.y) / near.scale], [600, 400]);
  assert.deepEqual(held({ scale: 1, x: 80, y: -5000 }, picture, room), { scale: 1, x: 0, y: -600 });
  assert.deepEqual(zoomed(near, 0.0001, at, picture, room, 0.5), start);
  assert.equal(zoomed(near, 900, at, picture, room, 0.5).scale, 16);
});
