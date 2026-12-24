/**
 * Checks Sienna against the Claude Code installed on this computer: after
 * Sienna moves, copies, shares or restores a project, does Claude Code really
 * find its memory and its conversations?
 *
 * It uses throwaway folders and a stand-in for the Claude API on this
 * computer, so it needs no account, costs nothing and touches no real data.
 *
 *   npm run test:cli
 */
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { backup, previewRestore, restore } from '../../src/core/backup.ts';
import { carry } from '../../src/core/carry.ts';
import { Journal } from '../../src/core/journal.ts';
import { ClaudeLibrary } from '../../src/core/library.ts';
import { findLocations, folderName, shortScratchpadName } from '../../src/core/paths.ts';
import type { CarryRequest } from '../../src/core/types.ts';

const MEMORY = 'MANGO-MEMORY';
const PROMPT = 'PINEAPPLE-SESSION';

/** Answers "ok" to everything and hands each request to the scenario it belongs to. */
const waiting = new Map<string, string[]>();
const server = http.createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    const [, who = '', ...rest] = (request.url ?? '').split('/');
    if (!rest.join('/').startsWith('v1/messages') || request.url?.includes('count_tokens')) return void response.writeHead(404, { 'content-type': 'application/json' }).end('{}');
    const body = Buffer.concat(chunks).toString('utf8');
    waiting.get(who)?.push(body);
    const { stream, model } = JSON.parse(body) as { stream?: boolean; model: string };
    const message = { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model, content: [] as object[], stop_reason: null as string | null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!stream) return void response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type: string, data: object): boolean => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'ok' } });
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
    send('message_stop', {});
    response.end();
  });
});

class Sandbox {
  readonly home: string;
  readonly env: Record<string, string>;
  readonly name: string;
  constructor(root: string, name: string) {
    this.name = name;
    this.home = path.join(root, name);
    const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC)/.test(key))) as Record<string, string>;
    this.env = {
      ...clean, HOME: this.home, USERPROFILE: this.home, CLAUDE_CONFIG_DIR: path.join(this.home, '.claude'), CLAUDE_CODE_TMPDIR: path.join(this.home, 'tmp'),
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${name}`, ANTHROPIC_API_KEY: 'not-a-key',
      DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
    };
  }
  async folder(...name: string[]): Promise<string> {
    const folder = path.join(this.home, ...name);
    await fsp.mkdir(folder, { recursive: true });
    await fsp.mkdir(this.env.CLAUDE_CODE_TMPDIR as string, { recursive: true });
    return folder;
  }
  /** Runs Claude Code once and returns everything it sent to the API. */
  async ask(cwd: string, prompt: string, ...options: string[]): Promise<string> {
    const requests: string[] = [];
    waiting.set(this.name, requests);
    await new Promise<void>((resolve, reject) => {
      const child = execFile('claude', ['-p', prompt, ...options], { cwd, env: this.env, timeout: 60_000 }, (error, stdout, stderr) =>
        error ? reject(new Error(`claude ${options.join(' ')} failed in ${cwd}: ${stdout}${stderr}`)) : resolve());
      child.stdin?.end();
    });
    return requests.join('\n');
  }
  async open(): Promise<ClaudeLibrary> {
    const library = new ClaudeLibrary(findLocations(this.env, this.home));
    library.at.tempRoots = library.at.tempRoots.filter((one) => one.startsWith(this.home));
    await library.scan();
    for (const project of library.projects) await library.files(project.id);
    return library;
  }
  /** A project with one conversation, one note and one scratchpad file. */
  async project(...name: string[]): Promise<{ folder: string; id: string; session: string }> {
    const folder = await this.folder(...name);
    await this.ask(folder, `Remember ${PROMPT}`);
    const data = path.join(this.env.CLAUDE_CONFIG_DIR as string, 'projects', folderName(folder));
    const session = (await fsp.readdir(data)).find((one) => one.endsWith('.jsonl'))?.slice(0, -6) ?? '';
    await fsp.mkdir(path.join(data, 'memory'), { recursive: true });
    await fsp.writeFile(path.join(data, 'memory', 'MEMORY.md'), `- [Fruit](fruit.md) — ${MEMORY}\n`);
    await fsp.writeFile(path.join(data, 'memory', 'fruit.md'), 'Mangoes.\n');
    return { folder, id: folderName(folder), session };
  }
  journal(): Journal {
    return new Journal(path.join(this.home, 'app-data'));
  }
}

const request = (projectId: string, to: string, mode: CarryRequest['mode']): CarryRequest => ({ projectId, to, mode, conversations: true, scratchpads: true, settings: true, updatePaths: false });

type Check = (what: string, ok: boolean) => void;
const scenarios: Record<string, (box: Sandbox, check: Check, root: string) => Promise<void>> = {
  async names(box, check) {
    const names = ['Café & co. (v2)_ü', 'plain', `long-${'name-'.repeat(30)}${'x'.repeat(40)}`];
    for (const name of names) {
      const folder = await box.folder(name, 'deeper-'.repeat(8));
      await box.ask(folder, 'hello');
      check(`files "${name.slice(0, 24)}" where Sienna expects it`, await fsp.stat(path.join(box.env.CLAUDE_CONFIG_DIR as string, 'projects', folderName(folder))).then(() => true, () => false));
    }
  },
  async move(box, check) {
    const { folder, id, session } = await box.project('code', 'old name');
    const to = path.join(box.home, 'code', 'new name');
    await fsp.rename(folder, to);
    check('without Sienna, the renamed folder has no memory', !(await box.ask(to, 'hello')).includes(MEMORY));
    const before = await box.open();
    await carry(before, box.journal(), request(id, to, 'move'));
    check('after a move, Claude Code reads the memory', (await box.ask(to, 'hello')).includes(MEMORY));
    check('after a move, the conversation resumes', (await box.ask(to, 'go on', '--resume', session)).includes(PROMPT));
  },
  async continue(box, check) {
    const { folder, id } = await box.project('one');
    const to = path.join(box.home, 'two');
    await fsp.rename(folder, to);
    const { activityId } = await carry(await box.open(), box.journal(), request(id, to, 'move'));
    check('after a move, --continue picks up the last conversation', (await box.ask(to, 'go on', '--continue')).includes(PROMPT));
    await fsp.rename(to, folder);
    await box.journal().undo(activityId as string);
    check('after undo, the old folder has its memory again', (await box.ask(folder, 'hello')).includes(MEMORY));
  },
  async copy(box, check) {
    const { id, folder, session } = await box.project('original');
    const to = await box.folder('independent');
    await carry(await box.open(), box.journal(), request(id, to, 'copy'));
    const copied = (await box.open()).conversations(folderName(to))[0]?.sessionId ?? '';
    check('a copied conversation has its own id', copied !== '' && copied !== session);
    const resumed = await box.ask(to, 'go on', '--resume', copied);
    check('a copy has the memory and resumes the conversation', resumed.includes(MEMORY) && resumed.includes(PROMPT));
    check('the original still resumes', (await box.ask(folder, 'go on', '--resume', session)).includes(PROMPT));
  },
  async share(box, check) {
    const { id } = await box.project('first');
    const to = await box.folder('second');
    await carry(await box.open(), box.journal(), request(id, to, 'share'));
    check('a shared memory is read from the second folder', (await box.ask(to, 'hello')).includes(MEMORY));
  },
  async link(box, check) {
    const { id } = await box.project('here');
    const to = path.join(box.home, 'link');
    await fsp.symlink(await box.folder('disk', 'there'), to);
    await carry(await box.open(), box.journal(), request(id, to, 'copy'));
    check('a folder that was chosen through a link has the memory', (await box.ask(to, 'hello')).includes(MEMORY));
  },
  async restore(box, check, root) {
    const { id, session } = await box.project('code', 'app');
    const file = path.join(box.home, 'app.sienna');
    const scratchpad = path.join(box.env.CLAUDE_CODE_TMPDIR as string, `claude-${process.getuid?.()}`, 's', shortScratchpadName(session), 'scratchpad');
    await fsp.mkdir(scratchpad, { recursive: true });
    await fsp.writeFile(path.join(scratchpad, 'draft.txt'), 'draft');
    await backup(await box.open(), { scope: { kind: 'project', projectId: id }, conversations: true, scratchpads: true, dependencies: false, personal: false }, file, 'test');

    const other = new Sandbox(root, 'restore-elsewhere');
    const folder = await other.folder('code', 'app');
    const library = await other.open();
    const { projects } = await previewRestore(library, file);
    check('the backup suggests the same folder under the other home', projects[0]?.suggestedFolder === folder);
    await restore(library, other.journal(), { file, targets: [{ projectId: id, folder, include: true }], personal: false, settings: true, mode: 'add' });
    const resumed = await other.ask(folder, 'go on', '--resume', session);
    check('on another computer, memory and conversation are back', resumed.includes(MEMORY) && resumed.includes(PROMPT));
    check('the scratchpad file is back', (await (await other.open()).files(id.replace(folderName(box.home), folderName(other.home)))).length === 1);
  },
};

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-cli-')));
const started = Date.now();
let failed = 0;
try {
  await Promise.all(Object.entries(scenarios).map(async ([name, run]) => {
    const check: Check = (what, ok) => {
      if (!ok) failed++;
      console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}`);
    };
    await run(new Sandbox(root, name), check, root).catch((error: Error) => check(`${name}: ${error.message}`, false));
  }));
} finally {
  server.close();
  await fsp.rm(root, { recursive: true, force: true });
}
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exitCode = failed ? 1 : 0;
