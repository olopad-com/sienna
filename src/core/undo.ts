/** Undoing, at the person's request or after Sienna was cut off, but never under an open session. */
import path from 'node:path';
import { isFolder } from './files.ts';
import { ancestors, type Change, type Journal } from './journal.ts';
import type { ClaudeLibrary } from './library.ts';
import { anyCase, folderName, memoryRoot, shortScratchpadName } from './paths.ts';
import type { Activity, Recovered, RunningSession, Undone } from './types.ts';

/** What an open session keeps writing to. */
function inUse(library: ClaudeLibrary, { sessionId, cwd }: RunningSession): string[] {
  const id = folderName(cwd);
  const { projectsDir, tempRoots } = library.at;
  const known = library.conversations().filter((one) => one.sessionId === sessionId).map((one) => one.path);
  return [
    ...known,
    path.join(projectsDir, id, `${sessionId}.jsonl`),
    path.join(projectsDir, id, 'memory'),
    path.join(projectsDir, folderName(memoryRoot(cwd)), 'memory'),
    ...tempRoots.flatMap((root) => [path.join(root, id, sessionId, 'scratchpad'), path.join(root, 's', shortScratchpadName(sessionId), 'scratchpad')]),
  ];
}

const guard = (library: ClaudeLibrary) => async (change: Change): Promise<void> => {
  const touched = new Set(change.paths().map(anyCase));
  for (const session of await library.running()) {
    if (!inUse(library, session).some((file) => ancestors(anyCase(file)).some((one) => touched.has(one)))) continue;
    throw new Error(`Claude Code is open in ${session.name || session.cwd}, and this moves files it is writing to. Close that session first.`);
  }
  if (change.state !== 'done') return;
  // Someone may have linked another project to a memory that this would take away, with Sienna or by hand.
  const back = new Set<string>();
  for (const one of change.steps) if (one.op === 'move' && one.to.startsWith(change.folder) && (await isFolder(one.to))) back.add(anyCase(one.from));
  const leaving = new Set(change.brought().map(anyCase).filter((one) => !back.has(one))); // What was set aside from there comes back, and is read again.
  const ours = new Set(change.links().map(anyCase));
  for (const { id, link, chain } of await library.memoryLinks()) {
    const [reader, read] = [ancestors(anyCase(link)), ancestors(anyCase(chain[0] ?? ''))];
    if (ours.has(anyCase(link)) || !read.some((one) => leaving.has(one)) || reader.some((one) => leaving.has(one))) continue;
    throw new Error(`${library.projects.find((one) => one.id === id)?.name ?? id} reads its memory from there. Give it a copy of its own first.`);
  }
};

export const undoChange = (library: ClaudeLibrary, journal: Journal, id: string): Promise<Undone> => journal.undo(id, guard(library));
export const listChanges = (library: ClaudeLibrary, journal: Journal): Promise<Activity[]> => journal.list(guard(library));
export async function recover(library: ClaudeLibrary, journal: Journal): Promise<Recovered[]> {
  await journal.tidy();
  if (!(await journal.unfinished())) return [];
  // Which files an open session writes to is only known after a look at them.
  await library.scan();
  return journal.recover(guard(library));
}
