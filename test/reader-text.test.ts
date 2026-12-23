import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellsOf, isNumber, rowsOf, separatorOf } from '../src/ui/reader/csv.ts';
import { findIn, firstFrom, patternOf } from '../src/ui/reader/find.ts';
import { prettyJson, prettyLines } from '../src/ui/reader/pretty.ts';
import { Stretch } from '../src/ui/reader/stretch.ts';

test('finds what was typed, whatever its case or signs', () => {
  assert.equal(patternOf('  '), null);
  const text = 'Late, late (1.5) LATE a+b';
  assert.deepEqual(findIn(text, patternOf('late')!), [0, 6, 17]);
  assert.deepEqual(findIn(text, patternOf('late')!, 1), [6, 17]);
  assert.deepEqual(findIn(text, patternOf('(1.5)')!), [11]);
  assert.deepEqual(findIn(text, patternOf('A+B')!), [22]);
  assert.equal(findIn('x'.repeat(100), patternOf('x')!, 0, 10).length, 10);
  assert.deepEqual([0, 1, 6, 7, 18].map((at) => firstFrom([0, 6, 17], at)), [0, 1, 1, 2, 3]);
});

test('a stretch knows what to cut, at either end', () => {
  const MB = 1 << 20;
  const text = 'line\n'.repeat(10);
  const stretch = Stretch.of(5 * MB, 7 * MB, text);
  stretch.add(7 * MB + 10, 'half', 0);
  stretch.add(7 * MB + 20, 'half a line\n', 4);
  assert.deepEqual([stretch.from, stretch.to], [5 * MB, 7 * MB + 20]);
  stretch.put(3 * MB, text);
  stretch.put(1 * MB, text);
  assert.equal(stretch.cutEnd(4 * MB), 'half a line\n'.length + 50, 'small additions belong to the piece before them once it is short');
  assert.deepEqual([stretch.from, stretch.to], [1 * MB, 5 * MB]);
  assert.deepEqual(stretch.cutStart(2 * MB), { length: 50, breaks: 10 });
  assert.equal(stretch.from, 3 * MB);
  assert.deepEqual(stretch.cutStart(0), { length: 0, breaks: 0 }, 'the last piece stays');

  const open = Stretch.of(0, MB, 'one\ntwo');
  assert.ok(open.isLong, 'only waits for its line to end');
  open.add(MB + 1, '\n', 0);
  assert.ok(!open.isLong);
});

test('a line longer than a part is never cut through', () => {
  const stretch = Stretch.of(2 << 20, 4 << 20, 'the rest of a line\nmore\n');
  stretch.put(0, 'the start of ');
  assert.equal(stretch.cutEnd(0), 0);
  assert.deepEqual([stretch.from, stretch.to], [0, 4 << 20]);
});

test('JSON gets lines and keeps every value as it is written', () => {
  const text = '{"id":12345678901234567890,"v":1.0,"e":1E5,"s":"a, b: {\\"c\\"} \\\\","list":[1, 2,3],"deep":[{"x":null},[]],"none":{}}';
  const pretty = prettyJson(text)!;
  assert.equal(pretty, ['{', '  "id": 12345678901234567890,', '  "v": 1.0,', '  "e": 1E5,', '  "s": "a, b: {\\"c\\"} \\\\",', '  "list": [1, 2, 3],', '  "deep": [', '    {', '      "x": null', '    },', '    []', '  ],', '  "none": {}', '}'].join('\n'));
  assert.deepEqual(JSON.parse(pretty), JSON.parse(text));
  assert.equal(prettyJson('{"a":'), null);
  assert.equal(prettyJson('["a]","b"]'), '[\n  "a]",\n  "b"\n]');
  assert.equal(prettyLines('{"a":1}\n\nnot json\n'), '{\n  "a": 1\n}\n\nnot json\n');
});

test('rows and cells of a table', () => {
  const text = 'name,note\n"Marta","says ""yes"", then\nleaves"\nAnna,\n\n';
  const rows = rowsOf(text);
  assert.deepEqual(rows.map((at, i) => cellsOf(text.slice(at, rows[i + 1] ?? text.length).trimEnd(), ',')), [['name', 'note'], ['Marta', 'says "yes", then\nleaves'], ['Anna', '']]);
  assert.equal(rowsOf('a,5" pipe\nb,2\nc,3\n').length, 3, 'a stray quote does not swallow the rest');
  const inches = 'part,size,price\npipe a,5" pipe,1\nb,2,2\nc,3,3\npipe b,6" pipe,4\ne,"7"" x"" 5",5\n';
  assert.deepEqual(rowsOf(inches).map((at) => inches.slice(at).split(',', 1)[0]), ['part', 'pipe a', 'b', 'c', 'pipe b', 'e'], 'a quote only counts where a cell begins');
  const other = 'a;b\n1;"x\ny"\n2;5" z\n3;6" z\n';
  assert.equal(rowsOf(other, ';').length, 4);
  const half = 'a,b\n1,"x\ny"\n2,"and\n';
  assert.deepEqual([rowsOf(half, ',', true, false).length, rowsOf(half).length], [3, 3], 'the rest of an open cell may still come');
  assert.deepEqual(rowsOf(`${half}3,z\n`), [0, 4, 12, 19], 'the rows before a cell that is never closed stay whole');
  assert.equal(separatorOf('a;b;c\n1,5;2;3\n', 'x.csv'), ';');
  assert.equal(separatorOf('a\tb\n1\t2\n', 'x.csv'), '\t');
  assert.deepEqual(['1,411', '-5.38', '12 %', '1e5', '13:50', 'five', ''].map(isNumber), [true, true, true, true, false, false, false]);
});

test('the time to find the rows grows with the text, not with its square', () => {
  const rows = Array.from({ length: 200_000 }, (_, i) => `${i},harbour ${i % 40},${i % 97}`).join('\n');
  for (const [what, text] of [['no quote', rows], ['a stray one at the start', `"open,1,2\n${rows}`], ['two inch marks', `a,5" pipe,1\n${rows}\nb,6" pipe,2`]] as const) {
    const started = performance.now();
    assert.equal(rowsOf(text).length, text.split('\n').length, what);
    const took = performance.now() - started;
    assert.ok(took < 2000, `${what}: ${Math.round(took)} ms`);
  }
});
