import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note, ScratchFile } from '../src/core/types.ts';
import { languageWord, linkedIn, noteNamed, plainText, readIndex, toHtml, withoutTitle } from '../src/ui/markdown.ts';

const note = (file: string, title: string, type = 'project'): Note => ({ kind: 'note', projectId: 'p', file, path: `/memory/${file}`, title, summary: `About ${title}`, type, bytes: 1, modified: 1 });
const notes = [note('deploy-before-nine.md', 'Deploy before nine', 'feedback'), note('people/marta.md', 'Marta signs off', 'user')];
const words = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

test('finds the note a link means', () => {
  for (const name of ['deploy-before-nine', 'deploy-before-nine.md', 'Deploy before nine', 'deploy_before_nine', './deploy-before-nine.md']) assert.equal(noteNamed(notes, name)?.file, 'deploy-before-nine.md', name);
  assert.equal(noteNamed(notes, 'marta')?.file, 'people/marta.md');
  assert.equal(noteNamed(notes, 'nobody'), null);
});

test('a link says the title and the kind of its note, or that it is missing', () => {
  const html = toHtml('See [[deploy-before-nine]], [her](people/marta.md) and [[night-releases]].', { notes, memory: true });
  assert.match(html, /<a class="note" href="note:deploy-before-nine\.md" data-type="feedback" title="About Deploy before nine"><span class="sign"><\/span>Deploy before nine<\/a>/);
  assert.match(html, /data-type="user"[^>]*><span class="sign"><\/span>her<\/a>/);
  assert.match(html, /<a class="note missing" href="note:night-releases"[^>]*><span class="sign"><\/span>night releases<\/a>/);
  assert.equal(words(toHtml('Not a note: [[night-releases]]', { notes })), 'Not a note: [[night-releases]]', 'outside a note two brackets are only text');
  assert.deepEqual(linkedIn('[[marta]] [x](people/marta.md#top) `[[deploy-before-nine]]` [[nobody]]', notes).map((one) => one.file), ['people/marta.md']);
});

test('only a link that can be opened is one', () => {
  const own = { path: '/tmp/session/scratchpad/plan.md' } as ScratchFile;
  const html = toHtml('[a](/tmp/session/scratchpad/plan.md) [b](/etc/hosts) [c](https://example.org) [d](javascript:alert(1)) [e](file:///etc/hosts)', { file: (path) => (path === own.path ? own : null) });
  assert.match(html, /<a class="file" href="own:%2Ftmp%2Fsession%2Fscratchpad%2Fplan\.md"/);
  assert.match(html, /<a title="\/etc\/hosts">b<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.org">c<\/a>/);
  assert.doesNotMatch(html, /href="(javascript|file)/);
});

test('nothing in a text becomes markup', () => {
  for (const text of ['<img src=x onerror="a()">', '**Why:** <script>a()</script>', '[[<b>x</b>]]', '```<img/onerror=a()>\n<script>a()</script>\n```', '| <i>a</i> |\n| --- |\n| <i>b</i> |', '- [x] <b>x</b>', '![<b>](https://example.org/"><script>a()</script>)']) {
    const html = toHtml(text, { notes, memory: true, folder: '/memory' });
    assert.doesNotMatch(html, /<(img|script|b|i)\b/, text);
  }
  assert.match(toHtml('![chart](chart.png)', { folder: '/memory' }), /<img src="[^"]+chart\.png" alt="chart"/);
  const image = (text: string) => /src="([^"]+)"/.exec(toHtml(text, { folder: '/memory' }))?.[1];
  assert.equal(image('![](</memory/été mon.png>)'), image('![](<été mon.png>)'), 'a full path leads to the same file');
  assert.equal(decodeURIComponent(image('![](C:/memory/mon.png)')!), 'sienna://file/?path=C:/memory/mon.png', 'a drive is no kind of address');
  assert.equal(decodeURIComponent(image('![](<c:\\memory\\my mon.png>)')!), 'sienna://file/?path=c:\\memory\\my mon.png');
  for (const url of ['https://example.org/a.png', '//example.org/a.png', '/\\example.org/a.png', '\\\\\\\\example.org/a.png']) {
    const html = toHtml(`![](${url})`, { folder: '/memory' });
    assert.doesNotMatch(html, /<img/, 'no picture comes from the network');
    assert.match(html, /<a href="https:\/\/example\.org\/a\.png">/, url);
  }
});

test('Why and How to apply stand apart, with every word kept', () => {
  const text = 'It is late.\n\n**Why:** the hall\nis full.\n**How to apply:** in the morning:\n\n- before nine\n- never on Saturday\n\n**Status**: used.\n\nThe end.';
  const html = toHtml(text, { memory: true });
  assert.deepEqual([...html.matchAll(/class="label">([^<]+)</g)].map((one) => one[1]), ['Why', 'How to apply', 'Status']);
  assert.equal(words(html), 'It is late. Why:the hall is full. How to apply:in the morning: before nine never on Saturday Status:used. The end.');
  const parts = html.split('<div class="labelled">');
  assert.match(parts[2]!, /<ul>/, 'the list belongs to How to apply');
  assert.doesNotMatch(parts[3]!.slice(0, parts[3]!.indexOf('</div></div>')), /The end/, 'a short label holds only its own line');
  for (const same of ['**Why**: a', 'Why: a', '**How to apply**: a', '**Reach:** a']) assert.match(toHtml(same, { memory: true }), /class="label"/, same);
  for (const other of ['**Important** a', 'Note: a', '**A label that is much too long to be a label at all:** a', '**1.** a']) assert.doesNotMatch(toHtml(other, { memory: true }), /class="label"/, other);
  assert.doesNotMatch(toHtml('**Why:** a'), /class="label"/, 'only in a note');
});

test('ticks, tables, headings and code are drawn as what they are', () => {
  const ticks = toHtml('- [x] done\n- [ ] open\n- plain [x]');
  assert.equal(ticks.match(/class="task"/g)?.length, 2);
  assert.equal(ticks.match(/aria-label="Done"/g)?.length, 1);
  assert.match(toHtml('# A\n\n## B'), /<h2>A<\/h2>[\s\S]*<h3>B<\/h3>/);
  assert.match(toHtml('```ts\na\nb\n```'), /class="code named"><div class="bar"><span>TypeScript<\/span>[\s\S]*<code class="language-ts">/);
  assert.match(toHtml('```\none\n```'), /class="code one"><div class="bar"><span><\/span>/);
  assert.match(toHtml('a\nb', { breaks: true }), /a<br>\nb/);
  const table = toHtml('| a | b | c |\n| --- | ---: | :-: |\n| 1 | 2 | 3 |');
  assert.match(table, /<th>a<\/th>\s*<th class="right">b<\/th>\s*<th class="center">c<\/th>[\s\S]*<td>1<\/td>\s*<td class="right">2<\/td>/);
  assert.doesNotMatch(table, /style=/, 'the page refuses styles in a text');
  assert.deepEqual(['ts', 'typescript', 'bash', 'text', ''].map(languageWord), ['TypeScript', 'TypeScript', 'Shell', '', '']);
});

test('reads the list of notes', () => {
  assert.deepEqual(readIndex('# Memory\n\n- [A *b*](a.md) — first `x`\n- [C](c.md): second\n  goes on\n\nOther words\n\n- [D](d.md)\n- no link'), [
    { type: 'text', text: '# Memory\n' },
    { type: 'notes', notes: [{ file: 'a.md', title: 'A b', hook: 'first x' }, { file: 'c.md', title: 'C', hook: 'second goes on' }] },
    { type: 'text', text: 'Other words\n' },
    { type: 'notes', notes: [{ file: 'd.md', title: 'D', hook: '' }] },
    { type: 'text', text: '- no link' },
  ]);
  assert.equal(plainText('**a** `b` [c](d)'), 'a b c');
  assert.equal(withoutTitle('# Release *steps*\n\nText', 'Release steps'), 'Text');
  assert.equal(withoutTitle('# Other\n\nText', 'Release steps'), '# Other\n\nText');
});
