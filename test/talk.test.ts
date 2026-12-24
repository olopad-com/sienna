import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block, Message, ScratchFile } from '../src/core/types.ts';
import { changeOf, compareLines, dayName, endsWaiting, errorOf, fileFinder, fromTo, inWords, keepSame, nameOf, neighbourFinder, numbered, optionsOf, outcomeOf, pathOf, piecesOf, printed, spokeAt, type Step } from '../src/ui/talk.ts';

const at = (day: number, hour = 9, minute = 0): number => new Date(2026, 2, day, hour, minute).getTime();
/** Asked with one line, or with named fields. Without a result, it waits. */
const step = (name: string, asked: string | Record<string, string> = '', result: string | null = 'ok', failed = false): Step => ({
  type: 'tool', name, summary: typeof asked === 'string' ? asked : '', fields: typeof asked === 'string' ? { command: asked } : asked, result: result ?? '', answered: result !== null, failed,
});
const say = (text: string): Block => ({ type: 'text', text });
const picture: Block = { type: 'image', media: 'image/png', data: 'AA' };
const message = (position: number, role: Message['role'], time: number, ...blocks: Block[]): Message => ({ id: String(position), at: position, role, time, blocks });

test('days and dates as people say them', () => {
  assert.deepEqual([12, 11, 9].map((day) => dayName(at(day), at(12, 20))), ['Today', 'Yesterday', '9 March']);
  assert.equal(dayName(new Date(2025, 2, 9).getTime(), at(12)), '9 March 2025');
  assert.equal(fromTo(at(12, 9), at(12, 18)), '12 Mar 2026');
  assert.equal(fromTo(at(12), at(13)), '12 to 13 Mar 2026');
  assert.equal(fromTo(new Date(2025, 11, 30).getTime(), at(2)), '30 Dec 2025 to 2 Mar 2026');
  assert.equal(fromTo(0, at(2)), '2 Mar 2026');
});

test('a conversation in pieces', () => {
  const pieces = piecesOf([
    message(0, 'user', at(10, 9, 0), say('Hello')),
    message(1, 'assistant', at(10, 9, 0), say('Hi'), step('Read'), step('Grep')),
    message(5, 'assistant', at(10, 9, 5), step('Bash')),
    message(7, 'user', at(10, 9, 6), picture),
    message(8, 'assistant', at(10, 9, 7), say('Done')),
    message(9, 'summary', at(11, 9, 0), say('Before')),
    message(10, 'user', at(11, 9, 4), say('Look'), picture),
    message(11, 'assistant', at(11, 9, 9), say('Yes')),
  ], 12);
  assert.deepEqual(pieces.map((one) => one.type), ['day', 'you', 'claude', 'text', 'steps', 'pictures', 'text', 'day', 'summary', 'you', 'claude', 'text']);
  assert.deepEqual(pieces.filter((one) => one.type === 'steps').map((one) => one.steps.length), [3], 'steps in a row are one group, across messages');
  assert.deepEqual(pieces.filter((one) => one.type === 'claude').map((one) => one.time), [0, at(11, 9, 9)], 'the same minute is not said twice');
  assert.equal(new Set(pieces.map((one) => one.key)).size, pieces.length);
  assert.deepEqual(pieces.map((one) => one.at), pieces.map((one) => one.at).toSorted((a, b) => a - b));
});

test('an interruption stands between two answers, and is no message', () => {
  const pieces = piecesOf([message(0, 'user', at(10), say('Go')), message(1, 'assistant', at(10), step('Bash', 'x', null)), message(2, 'stop', at(10), say('[…]')), message(3, 'assistant', at(10), say('Fine'))], 4);
  assert.deepEqual(pieces.map((one) => one.type), ['day', 'you', 'claude', 'steps', 'stop', 'claude', 'text']);
  assert.equal(endsWaiting([message(1, 'assistant', 1, step('Bash', 'x', null)), message(2, 'stop', 1, say('[…]'))]), false, 'what was interrupted gets no answer');
});

test('what did not change stays the same thing', () => {
  const [first, second] = [message(0, 'user', at(10), say('a')), message(1, 'assistant', at(10), step('Read'))];
  const before = piecesOf([first, second], 2);
  const after = keepSame(piecesOf([first, second, message(2, 'assistant', at(10), step('Bash'))], 3), before);
  assert.equal(after[1], before[1]);
  assert.notEqual(after.at(-1), before.at(-1), 'the group of steps grew');
});

test('a step waits until its answer is there, or until the person speaks again', () => {
  const asked = message(0, 'user', 1, say('Run both'));
  const [silent, waits] = [step('Bash', 'a', ''), step('Bash', 'b', null)];
  assert.equal(endsWaiting([asked, message(1, 'assistant', 1, silent)]), false, 'an empty answer is one');
  assert.equal(endsWaiting([asked, message(1, 'assistant', 1, waits, silent)]), true, 'the first may be the slower one');
  assert.equal(endsWaiting([asked, message(1, 'assistant', 1, waits, silent), message(4, 'user', 1, picture)]), true, 'a picture is the answer to another step');
  const later = [asked, message(1, 'assistant', 1, waits), message(3, 'user', 1, say('Never mind'))];
  assert.equal(endsWaiting(later), false);
  assert.equal(spokeAt(later), 3);
  assert.equal(spokeAt([message(1, 'assistant', 1, waits)]), -1);
});

test('says what a step was asked, whatever its text looks like', () => {
  const edit = step('Edit', { file_path: '/a/b.ts', old_string: 'one\nnew_string: 2', new_string: 'one\nold_string: 3\nfile_path: /c', replace_all: 'false' });
  assert.equal(pathOf(edit), '/a/b.ts');
  assert.deepEqual(changeOf(edit)?.map((one) => one.sign + one.text), [' one', '-new_string: 2', '+old_string: 3', '+file_path: /c']);
  assert.deepEqual(outcomeOf(edit), { text: '+2 −1', says: '2 lines added, 1 removed' });
  assert.equal(changeOf(step('Edit', { old_string: 'a', new_string: 'b\n… 1,200 more characters' })), null, 'half a change is none');
  assert.equal(outcomeOf(step('Write', { file_path: '/a/post.yaml', content: 'title: Hello\nauthor: Anna\ncontent: First words\nend: yes\n' })).text, '4 lines');
  assert.equal(pathOf(step('Grep', { pattern: 'x', path: '/a' })), null);
  assert.deepEqual(nameOf(step('mcp__browser__take_picture')), { name: 'take picture', of: 'browser' });
});

test('says what else changed what a step did', () => {
  assert.equal(optionsOf(step('Bash', { command: 'x', description: 'Deploy', dangerouslyDisableSandbox: 'true', run_in_background: 'true', timeout: '300000' })), 'Outside the sandbox, in the background, stops after 5 min');
  assert.equal(optionsOf(step('Bash', { command: 'x', dangerouslyDisableSandbox: 'false', run_in_background: 'false', timeout: '90000' })), 'Stops after 1 min 30 s');
  assert.equal(optionsOf(step('Bash', { command: 'x', timeout: '119999' })), 'Stops after 2 min');
  assert.equal(optionsOf(step('Bash', 'x')), '');
  assert.equal(optionsOf(step('Edit', { old_string: 'a', new_string: 'b', replace_all: 'true' })), 'Every occurrence');
  assert.equal(optionsOf(step('mcp__browser__wait', { timeout: '30' })), '', 'only where the meaning is known');
});

test('compares lines', () => {
  const signs = (a: string, b: string): string => compareLines(a, b).map((one) => one.sign + one.text).join('|');
  assert.equal(signs('a\nb\nc\nd', 'a\nx\nc\ny\nd'), ' a|-b|+x| c|+y| d');
  assert.equal(signs('', 'a'), '+a');
  assert.equal(signs('a', ''), '-a');
  assert.equal(signs('gone\n', ''), '-gone', 'one line, not two');
  const [long, other] = [0, 1].map((n) => Array.from({ length: 2000 }, (_, i) => `${i % 7}${n}`).join('\n')) as [string, string];
  assert.equal(compareLines(long, other).length, 4000);
});

test('what came of a step', () => {
  assert.equal(outcomeOf(step('Bash', 'x', '')).text, 'No output');
  assert.equal(outcomeOf(step('Bash', 'x', null)).text, 'No answer');
  assert.equal(outcomeOf(step('Edit', { old_string: 'a', new_string: 'b' }, null)).text, 'No answer', 'nobody knows whether it was done');
  assert.equal(outcomeOf(step('Read', 'x', 'A picture, shown below')).text, 'A picture');
  assert.equal(outcomeOf(step('Read', 'x', 'a\nb\n')).text, '2 lines');
  assert.equal(outcomeOf(step('Bash', 'x', 'a', true)).text, 'Failed');
  assert.equal(errorOf(step('Bash', 'x', 'Exit code 1\n\n✗ high tide\n  more', true)), '✗ high tide');
  assert.equal(errorOf(step('Bash', 'x', 'Exit code 1', true)), 'Exit code 1');
  assert.equal(errorOf(step('Edit', 'x', 'File has not been read yet', true)), 'File has not been read yet');
  assert.equal(printed('\u001b[31mred\u001b[0m'), 'red');
  assert.deepEqual(numbered('     1→a\n     2→\tb'), { numbers: ['1', '2'], code: 'a\n\tb' });
  assert.equal(numbered('1 → a\nb'), null);
  assert.deepEqual(numbered('1\tall there is'), { numbers: ['1'], code: 'all there is' });
  assert.deepEqual(numbered('9\ta\n10\tb\n1\n… 1,200 more characters'), { numbers: ['9', '10', '1'].slice(0, 2), code: 'a\nb\n… 1,200 more characters' }, 'cut in the middle of a number');
  assert.equal(outcomeOf(step('Write', { file_path: '/a', content: '' })).text, '0 lines');
  assert.equal(outcomeOf(step('MultiEdit', { file_path: '/a' }, 'Applied 3 edits')).text, '', 'how long its own answer is says nothing');
});

test('steps in words', () => {
  assert.equal(inWords([step('Read', 'a'), step('Read', 'a'), step('Read', 'b'), step('Bash', 'x'), step('Bash', 'x')]), 'Read 2 files, ran 2 commands');
  assert.equal(inWords([step('Grep'), step('mcp__notes__find_all')]), 'Searched once, used notes');
});

test('finds a file of the conversation by its path', () => {
  const file = (path: string, name: string): ScratchFile => ({ kind: 'file', projectId: 'p', sessionId: 'one-id', area: 'scratchpad', file: name, path, bytes: 1, modified: 1, goes: null, look: 'text', title: null, bundle: null, link: null });
  const plan = file('/private/tmp/claude/p/one-id/scratchpad/a/plan.md', 'a/plan.md');
  const find = fileFinder([plan], 'one-id');
  assert.equal(find(plan.path), plan);
  assert.equal(find('/tmp/claude/p/one-id/scratchpad/a/plan.md'), plan);
  assert.equal(find('/tmp/claude/p/other-id/scratchpad/a/plan.md'), null);
  assert.equal(find('/home/me/plan.md'), null);

  const near = neighbourFinder([plan], 'one-id', '/private/tmp/claude/p/one-id/scratchpad/notes');
  assert.deepEqual(['../a/plan.md', './../a/./plan.md', plan.path, 'plan.md', '../../../../../../../../../../x'].map(near), [plan, plan, plan, null, null]);
  const there = file('C:\\Temp\\claude\\p\\one-id\\scratchpad\\a\\plan.md', 'a/plan.md');
  assert.equal(neighbourFinder([there], 'one-id', 'C:\\Temp\\claude\\p\\one-id\\scratchpad')('a/plan.md'), there);
});
