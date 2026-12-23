import assert from 'node:assert/strict';
import { test } from 'node:test';
import { between, justify, type Line } from '../src/ui/files/justify.ts';

const GAP = 10;
const wide = ({ widths }: Line): number => widths.reduce((sum, one) => sum + one, 0) + GAP * (widths.length - 1);
/** The same row of numbers every time. */
function ratios(count: number, seed = 7): number[] {
  let at = seed;
  return Array.from({ length: count }, () => 0.46 + ((at = (at * 48271) % 2147483647) / 2147483647) * 2.94);
}

test('every picture is in one row, in its order', () => {
  for (const count of [1, 2, 3, 17, 500]) {
    const lines = justify(ratios(count), 1100, 170, GAP);
    assert.equal(lines[0]?.from, 0);
    assert.equal(lines.at(-1)?.to, count);
    for (const [i, line] of lines.entries()) {
      assert.equal(line.widths.length, line.to - line.from);
      assert.ok(line.widths.length > 0);
      if (i) assert.equal(line.from, lines[i - 1]?.to);
    }
  }
});

test('rows end exactly at the edge, but for the last one', () => {
  for (const width of [240, 431, 686, 1112, 2300]) {
    const lines = justify(ratios(400), width, 170, GAP);
    for (const line of lines.slice(0, -1)) assert.equal(wide(line), width);
    assert.ok(wide(lines.at(-1)!) <= width);
  }
});

test('rows are near the height that was asked for, and nothing is cropped', () => {
  const list = ratios(600);
  for (const line of justify(list, 1100, 170, GAP).slice(0, -1)) {
    assert.ok(line.height > 170 / 1.6 && line.height < 170 * 1.6, `${line.height}`);
    for (const [i, width] of line.widths.entries()) assert.ok(Math.abs(width - list[line.from + i]! * line.height) < 5);
  }
});

test('a last row that is not full is not stretched, one that is nearly full is', () => {
  const [short] = justify([1.5, 1.5], 1100, 170, GAP);
  assert.equal(short?.height, 170);
  assert.deepEqual(short?.widths, [255, 255]);
  const [nearly] = justify([1.5, 1.5, 1.5, 1.5], 1100, 170, GAP);
  assert.equal(wide(nearly!), 1100);
});

test('a very wide picture has a row for itself, and one that is wider than the window gets lower', () => {
  const lines = justify([1, 3.4, 1], 300, 170, GAP);
  const alone = lines.find((one) => one.from === 1);
  assert.deepEqual([alone?.to, alone?.widths, alone?.height], [2, [300], 88]);
});

test('nothing to lay out, and no room for it', () => {
  assert.deepEqual(justify([], 1100, 170, GAP), []);
  assert.deepEqual(justify([1, 2], 0, 170, GAP), []);
});

test('two thousand pictures take no time', () => {
  const list = ratios(2000);
  const start = performance.now();
  for (let i = 0; i < 10; i++) justify(list, 1100, 170, GAP);
  assert.ok(performance.now() - start < 200);
});

test('finds the rows in sight', () => {
  const tops = [0, 40, 80, 120, 160];
  assert.deepEqual(between(tops, 0, 10), [0, 1]);
  assert.deepEqual(between(tops, 39, 41), [0, 2]);
  assert.deepEqual(between(tops, 40, 80), [1, 3]);
  assert.deepEqual(between(tops, -200, 1000), [0, 4]);
  assert.deepEqual(between(tops, 1000, 2000), [4, 4]);
  assert.deepEqual(between([0], 0, 500), [0, 0]);
});
