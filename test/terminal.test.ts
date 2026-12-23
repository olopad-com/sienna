import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Terminal, type Printed } from '../src/ui/terminal.ts';

const E = '\u001b';
/** Shows chunks one after the other, the way the reader does. */
const show = (...chunks: string[]): { text: string; last: Printed } => {
  const terminal = new Terminal();
  let text = '';
  let last: Printed = { drop: 0, text: '', marks: [] };
  for (const chunk of chunks) {
    last = terminal.read(chunk);
    text = text.slice(0, text.length - last.drop) + last.text;
  }
  return { text, last };
};

test('colours become marks and leave the text clean', () => {
  const { text, last } = show(`${E}[2m12:00${E}[0m ${E}[1;31mERROR${E}[0m no ${E}[38;5;208manswer${E}[39m ${E}]8;;https://x.y${E}\\link${E}]8;;${E}\\${E}[K\n`);
  assert.equal(text, '12:00 ERROR no answer link\n');
  assert.deepEqual(last.marks.map((one) => [text.slice(one.from, one.to), one.look]), [['12:00', 'dim'], ['ERROR', 'red bold'], ['answer', 'yellow']]);
});

test('a progress bar shows its last state, also when it arrives in pieces', () => {
  assert.equal(show('10%\r50%\r100%\ndone\n').text, '100%\ndone\n');
  assert.equal(show('start\n10%', '\r50%', '\r', '100%\r', '\nend').text, 'start\n100%\nend');
});

test('a progress line that goes on for hours stays one state', () => {
  const state = (i: number): string => `${E}[32mframe=${i}${E}[0m fps= 24 q=28.0 size= 9000kB time=00:00:30.04 bitrate= 998.2kbits/s speed=1.02x`;
  const steps = Array.from({ length: 1500 }, (_, i) => state(i + 1));
  const plain = state(1500).replace(/\u001b\[\d+m/g, '');
  for (const all of [steps.map((one) => `\r${one}`), steps.map((one) => `${one}\r`)]) {
    const { text, last } = show('start\n', ...all);
    assert.equal(text, `start\n${plain}`);
    assert.deepEqual(last.marks, [{ from: 0, to: 'frame=1500'.length, look: 'green' }]);
    assert.equal(show('start\n', ...all, '\nend').text, `start\n${plain}\nend`);
  }
  const { last } = show(`${E}[31m`, ...Array.from({ length: 700 }, (_, i) => `\r${String(i).padStart(100)}`));
  assert.equal(last.marks[0]?.look, 'red', 'a colour set long ago still holds');
});

test('a colour code cut in two is not shown, and a colour goes on over lines', () => {
  const { text, last } = show(`a ${E}[3`, `1mred\nstill red${E}`, `[0m plain`);
  assert.equal(text, 'a red\nstill red plain');
  assert.deepEqual(last.marks, [{ from: 0, to: 9, look: 'red' }]);
});

test('line ends of every system, and none at all', () => {
  assert.equal(show('a\r\nb\r', '\nc').text, 'a\nb\nc');
  assert.equal(show('x'.repeat(70_000), 'y').text.length, 70_001);
  assert.equal(show('', 'a').text, 'a');
});
