/** Run by safety.test.ts: starts a move and is killed after the files have moved, before the settings have. Or starts an undo, and is killed at its second file. */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { openLibrary } from './help.ts';
import { carry } from '../src/core/carry.ts';
import { Journal } from '../src/core/journal.ts';

const { sample, journal, request, undo } = JSON.parse(process.env.KILLED ?? '{}');
const library = await openLibrary({ ...sample, code: (name: string) => path.join(sample.home, 'code', name) });
const { rename } = fsp;
let back = 0;
fsp.rename = async (from, to) => {
  if (undo ? String(from).includes('activity') && ++back === 2 : String(to).endsWith('.claude.json')) {
    process.stdout.write('half-way', () => process.kill(process.pid, 'SIGKILL'));
    await new Promise(() => undefined);
  }
  return rename(from, to);
};
if (undo) await new Journal(journal).undo(undo);
else await carry(library, new Journal(journal), request);
