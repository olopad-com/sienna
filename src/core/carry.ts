/**
 * Making Claude's knowledge follow a project to another folder.
 *
 *   move   the folder was renamed or moved: everything is re-filed
 *   copy   a new project starts from this one: each keeps its own from now on
 *   share  two folders, one memory: the second one links to the first
 */
import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderOf, keyFor, keyLike, mergeSettings, readConfig, settingsOf, shareableSettings } from './config-file.ts';
import { copyTranscript } from './copy-transcript.ts';
import { asFiled, exists, freeName, isFolder, linkChain, listFolder, sameContent, samePlace } from './files.ts';
import type { Change, Journal } from './journal.ts';
import type { ClaudeLibrary } from './library.ts';
import { anyCase, folderName, isInside, memoryRoot, replaceFolder, SESSION_ID, shortScratchpadName } from './paths.ts';
import { count } from '../shared/format.ts';
import type { CarryPlan, CarryRequest, Outcome, PlanLine, Problem, Project } from './types.ts';

const INDEX = 'MEMORY.md';

const isLink = (file: string): Promise<boolean> => fsp.lstat(file).then((stat) => stat.isSymbolicLink(), () => false);

type Relation = 'separate' | 'source links' | 'target links' | 'one';
/** Notes that belong to the new folder already are left as they are. */
const pathsMayChange = (relation: Relation, mode: CarryRequest['mode']): boolean => relation !== 'one' && (mode === 'move' || relation !== 'source links');

/**
 * Whether two projects read one memory, and which of them only links to it.
 * `one` is a folder that both reach without a link: a repository and its worktree.
 */
async function memoryRelation(library: ClaudeLibrary, sourceId: string, targetId: string): Promise<Relation> {
  if (sourceId === targetId) return 'one';
  const [source, target] = [sourceId, targetId].map((id) => path.join(library.projectFolder(id), 'memory')) as [string, string];
  const [a, b] = await Promise.all([source, target].map((one) => fsp.realpath(one).catch(() => null)));
  if (!a || a !== b) return 'separate';
  // With a link on both sides, the notes are somewhere else: the new folder's link is the one to replace.
  if (await isLink(target)) return 'target links';
  return (await isLink(source)) ? 'source links' : 'one';
}

/** Projects in folders below this one, each filed separately by Claude Code. */
function below(library: ClaudeLibrary, project: Project): Project[] {
  const { folder } = project;
  return folder ? library.projects.filter((one) => one.id !== project.id && one.folder && isInside(one.folder, folder)) : [];
}

/** The project that is in a folder already, if it is another one. */
const projectIn = (library: ClaudeLibrary, project: Project, folder: string): Project | undefined =>
  library.projects.find((one) => one !== project && one.id === library.idOf(folder));

export async function planCarry(library: ClaudeLibrary, request: CarryRequest): Promise<CarryPlan> {
  const project = library.project(request.projectId);
  const to = await asFiled(request.to);
  const root = memoryRoot(to);
  const from = project.folder;
  const problems: Problem[] = [];
  const lines: PlanLine[] = [];
  const stop = (text: string): void => void problems.push({ level: 'stop', text });
  const note = (text: string): void => void problems.push({ level: 'note', text });

  const target = projectIn(library, project, root);
  const targetHere = projectIn(library, project, to);
  const notes = library.notes(project.id);
  const nested = request.mode === 'share' ? [] : below(library, project);
  const sessions = library.conversations(project.id);

  if (!(await isFolder(to))) stop('That folder does not exist. Create or rename it first, then choose it here.');
  else if (from === to || folderName(to) === project.id) stop('That is the folder this project is already filed under.');
  if (request.mode === 'move' && !from) note('Sienna could not tell which folder this project came from, so settings kept by folder stay where they are.');
  // `App` and `app` on macOS and Windows.
  const respelled = folderName(to) !== project.id && ((await samePlace(library.projectFolder(project.id), library.projectFolder(folderName(to)))) || (from !== null && (await samePlace(from, to))));
  if (respelled && request.mode !== 'move') stop('These are two spellings of one folder. Choose Move to file everything under the new one.');
  else if (from && !respelled && isInside(to, from) && folderName(to) !== project.id) stop('That folder is inside this project. Choose one outside it.');
  if (request.mode === 'move' && project.folderState === 'present' && from !== to && !respelled) {
    note('The old folder still exists. After moving, Claude will know nothing about it. To keep both, choose Copy or Share.');
  }

  const running = await library.running();
  const inside = (folder: string | null, id: string) => running.filter((one) => anyCase(folderName(one.cwd)) === anyCase(id) || (folder !== null && isInside(one.cwd, folder)));
  if (request.mode === 'move') {
    const open = new Set([...inside(from, project.id), ...inside(to, folderName(to))].map((one) => one.name || one.cwd));
    if (open.size) stop(`Claude Code is open in this project: ${[...open].join(', ')}. Close ${open.size === 1 ? 'that session' : 'those sessions'} first, because Claude is still writing to these files.`);
  } else if (request.mode === 'share' && target && target.notes && inside(root, target.id).length) {
    stop('Claude Code is open in the folder you chose, and its notes have to be joined first. Close that session, then try again.');
  }
  if (project.memoryLink?.broken) note('This project shares its memory with one that is no longer there, so there are no notes to carry.');
  if (root !== to) note(`Claude reads memory from the root of a repository, so the notes are filed under ${root}.`);

  const relation = respelled ? 'separate' : await memoryRelation(library, project.id, folderName(root));
  const sameMemory = relation !== 'separate';
  if (sameMemory && request.mode === 'share') stop('These two folders already share one memory.');
  else if (relation === 'one' && notes.length) note('Claude already reads the same notes in both folders, so they stay where they are.');
  else if (relation === 'source links' && request.mode === 'move') note('The two folders share one memory today, so the notes are in the new one already.');
  else if (sameMemory && request.mode === 'copy') note('The two folders share one memory today. Copying ends that: each folder gets its own notes from now on.');

  const others = new Set(sessions.map((one) => one.cwd).filter((cwd) => cwd !== null && cwd !== from && folderName(cwd) === project.id));
  if (others.size && (request.mode === 'move' || (request.mode === 'copy' && request.conversations))) note(`Claude Code files ${[...others].join(' and ')} in the same place as this project, so its conversations come along.`);

  if (request.mode === 'share') {
    if (!notes.length) stop('This project has no notes to share.');
    lines.push({ what: `${count(notes.length, 'note')} shared`, short: count(notes.length, 'note'), detail: 'Both folders read and write the same memory. A note added in one appears in the other.' });
    if (target && target.notes && !sameMemory) lines.push({ what: `${count(target.notes, 'note')} joined`, detail: `${target.name} already has notes of its own. They are added to the shared memory.` });
  } else {
    const verb = request.mode === 'move' ? 'moved' : 'copied';
    if (notes.length && relation !== 'one' && !(relation === 'source links' && request.mode === 'move')) lines.push({ what: `${count(notes.length, 'note')} ${verb}`, short: count(notes.length, 'note'), detail: target?.notes && !sameMemory ? `Added to the ${count(target.notes, 'note')} already there. Nothing is overwritten.` : 'Claude reads them at the start of the next session.' });
    if (request.mode === 'move' || request.conversations) {
      if (sessions.length) lines.push({ what: `${count(sessions.length, 'conversation')} ${verb}`, short: count(sessions.length, 'conversation'), detail: request.mode === 'move' ? 'You can resume them from the new folder.' : 'Each copy gets an id of its own, so the originals stay as they are.' });
    }
    if (request.mode === 'move' || request.scratchpads) {
      const files = library.filesNow(project.id);
      if (files.length && (request.mode === 'move' || request.conversations)) lines.push({ what: `${count(files.length, 'scratchpad file')} ${verb}`, short: count(files.length, 'scratchpad file'), detail: 'They stay in the temp folder, under the new name.' });
    }
    const carried = request.mode === 'move' || request.conversations ? nested.filter((one) => one.conversations || one.notes) : [];
    for (const one of carried) {
      const folder = path.join(to, path.relative(from ?? '', one.folder ?? ''));
      lines.push({ what: `${path.relative(from ?? '', one.folder ?? '')} ${verb} too`, short: path.relative(from ?? '', one.folder ?? ''), detail: `${[one.conversations && count(one.conversations, 'conversation'), one.notes && count(one.notes, 'note')].filter(Boolean).join(' and ')}, filed under ${folder}` });
    }
    if (from && request.settings) {
      const config = await readConfig(library.at.configFile).catch(() => null);
      const settings = settingsOf(config, from)?.settings;
      if (!config) stop('~/.claude.json could not be read, so settings kept by folder can’t be carried. Untick them to go on.');
      else if (settings && (request.mode === 'move' || Object.keys(shareableSettings(settings)).length)) {
        lines.push({ what: `Folder settings ${verb}`, detail: request.mode === 'move' ? 'MCP servers, allowed tools and trust.' : 'MCP servers and allowed tools. Claude will ask whether you trust the new folder.' });
      }
    }
    if (request.mode === 'move' && project.sharedWith.length) {
      const names = project.sharedWith.map((id) => library.projects.find((one) => one.id === id)?.name ?? id);
      if (relation !== 'one') lines.push({ what: `${names.join(', ')} kept connected`, detail: 'Shares this memory, so its link is pointed at the new place.' });
    }
  }

  let notesWithOldPath = 0;
  if (from && request.mode !== 'share') {
    const texts = await Promise.all(notes.map((one) => fsp.readFile(one.path, 'utf8').catch(() => '')));
    notesWithOldPath = !pathsMayChange(relation, request.mode) ? 0 : texts.filter((text) => replaceFolder(text, from, to).count).length;
    if (notesWithOldPath && request.updatePaths) lines.push({ what: `Folder updated in ${count(notesWithOldPath, 'note')}`, detail: `${from} becomes ${to} where a note mentions it.` });
  }
  if (!lines.length && !problems.some((one) => one.level === 'stop')) stop('There is nothing to carry with these choices.');

  return {
    request: { ...request, to }, from, to, memoryRoot: root, lines, problems, notesWithOldPath,
    alreadyThere: { notes: sameMemory ? 0 : (target?.notes ?? 0), conversations: targetHere?.conversations ?? 0 },
  };
}

export async function carry(library: ClaudeLibrary, journal: Journal, request: CarryRequest): Promise<Outcome> {
  const plan = await planCarry(library, request);
  const blocked = plan.problems.find((one) => one.level === 'stop');
  if (blocked) throw new Error(blocked.text);
  const project = library.project(request.projectId);
  const title = { move: `${project.name} moved to ${path.basename(plan.to)}`, copy: `${project.name} copied to ${path.basename(plan.to)}`, share: `${path.basename(plan.to)} now shares ${project.name}’s memory` }[request.mode];
  const detail = plan.lines.map(({ what }, i) => (i ? what.replace(/^Folder/, 'folder') : what)).join(', ');

  const { id } = await journal.run(title, `${plan.from ?? project.id} → ${plan.to}. ${detail}.`, async (change) => {
    if (request.mode === 'share') await share(library, change, project, plan);
    else if (request.mode === 'move') await moveAll(library, change, project, plan);
    else await copyAll(library, change, project, plan);
  });
  const folder = request.mode === 'share' ? plan.memoryRoot : plan.to;
  const projectId = projectIn(library, project, folder)?.id ?? folderName(folder);
  library.remember(plan.to);
  library.forget();
  return { title, detail, activityId: id, projectId };
}

async function moveAll(library: ClaudeLibrary, change: Change, project: Project, plan: CarryPlan): Promise<void> {
  const { from, to } = plan;
  const oldMemory = path.join(library.projectFolder(project.id), 'memory');
  const newMemory = path.join(library.projectFolder(folderName(plan.memoryRoot)), 'memory');

  const readers = new Map(await Promise.all([project, ...below(library, project)].map(async ({ id }) => [id, await library.readersOf(id)] as const)));
  await moveProject(library, change, project.id, folderName(to), folderName(plan.memoryRoot));
  const moved = [{ ids: readers.get(project.id) ?? [], oldMemory, newMemory }];
  for (const one of below(library, project)) {
    const id = folderName(path.join(to, path.relative(from ?? '', one.folder ?? '')));
    await moveProject(library, change, one.id, id, id);
    moved.push({ ids: readers.get(one.id) ?? [], oldMemory: path.join(library.projectFolder(one.id), 'memory'), newMemory: path.join(library.projectFolder(id), 'memory') });
  }
  // Links hold a full path, so every project that shares one of these memories has to be told where it went.
  const newNames = new Map([[project.id, folderName(to)], ...below(library, project).map((one) => [one.id, folderName(path.join(to, path.relative(from ?? '', one.folder ?? '')))] as const)]);
  for (const one of moved) {
    for (const id of one.ids) {
      const link = path.join(library.projectFolder(newNames.get(id) ?? id), 'memory');
      if (link === one.newMemory || one.newMemory === one.oldMemory) continue;
      // Whoever reads it through another project stays connected with that one.
      if ((await linkChain(link))[0] === one.oldMemory) await change.link(one.newMemory, link);
    }
  }
  if (plan.notesWithOldPath && plan.request.updatePaths && from) await updatePaths(change, newMemory, from, to);
  if (from && plan.request.settings) {
    const { configFile } = library.at;
    const keys = Object.keys((await readConfig(configFile)).projects ?? {}).filter((key) => isInside(folderOf(key), from));
    for (const key of keys) {
      const folder = keyLike(path.join(to, path.relative(from, folderOf(key))), key);
      const settings = (await readConfig(configFile)).projects?.[key];
      if (!settings) continue;
      await change.settings(configFile, folder, (current) => mergeSettings(settings, current));
      await change.settings(configFile, key, () => null);
    }
    await change.repositories(configFile, (folder) => (isInside(folder, from) ? path.join(to, path.relative(from, folder)) : folder));
    await moveHistory(library, change, from, to);
  }
}

/** Re-files one project: its data folder, then its scratchpads. */
async function moveProject(library: ClaudeLibrary, change: Change, oldId: string, newId: string, memoryId: string): Promise<void> {
  const from = library.projectFolder(oldId);
  const to = library.projectFolder(newId);
  if (await renameOnly(change, from, to)) {
    // Both names lead to one folder, which has its new name now.
  } else if (memoryId === newId && !(await exists(to))) {
    await change.move(from, to);
  } else {
    // A worktree reads the memory of its repository, which then stays where it is.
    const stays = memoryId === oldId;
    if (!stays && (await exists(path.join(from, 'memory')))) await moveMemory(change, path.join(from, 'memory'), path.join(library.projectFolder(memoryId), 'memory'));
    await moveInto(change, from, to, stays ? 'memory' : undefined);
  }
  for (const root of library.at.tempRoots) {
    const scratch = path.join(root, oldId);
    const target = path.join(root, newId);
    if ((await exists(scratch)) && !(await renameOnly(change, scratch, target))) await moveInto(change, scratch, target);
  }
}

/**
 * `App` and `app` are one folder on macOS and Windows, and a link can make two
 * names lead to one folder anywhere. Moving file by file would then find every
 * file "already there", so only the name is changed.
 */
async function renameOnly(change: Change, from: string, to: string): Promise<boolean> {
  if (await samePlace(from, to)) {
    await change.move(from, to);
    return true;
  }
  const [source, target] = await Promise.all([from, to].map((one) => fsp.realpath(one).catch(() => null)));
  if (!source || source !== target) return false;
  if (await isLink(from)) await change.setAside(from);
  else {
    await change.setAside(to);
    await change.move(from, to);
  }
  return true;
}

/** Moves entries one by one into a folder that may already hold some. */
async function moveInto(change: Change, from: string, to: string, leave?: string): Promise<void> {
  for (const entry of await listFolder(from)) {
    if (entry.name === leave) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (!(await exists(target))) await change.move(source, target);
    else if (entry.isDirectory() && (await isFolder(target))) await moveInto(change, source, target);
    else if (SESSION_ID.test(entry.name.slice(0, -6)) && entry.name.endsWith('.jsonl')) await joinConversation(change, source, target);
    else if (await sameContent(source, target).catch(() => false)) await change.setAside(source);
    else await change.move(source, await freeName(target));
  }
  await change.dropEmpty(from);
}

/** One conversation in two places, as after copying a project by hand: the one that goes further wins, and if they parted, both stay. */
async function joinConversation(change: Change, source: string, target: string): Promise<void> {
  const [ours, theirs] = await Promise.all([fsp.stat(source), fsp.stat(target)]);
  if (await sameContent(source, target, Math.min(ours.size, theirs.size))) {
    if (ours.size <= theirs.size) return change.setAside(source);
    await change.setAside(target);
    return change.move(source, target);
  }
  const [oldId, newId] = [path.basename(source, '.jsonl'), randomUUID()];
  const copy = path.join(path.dirname(target), `${newId}.jsonl`);
  await change.create(copy, (at) => copyTranscript(source, at, oldId, newId));
  await change.setAside(source);
}

async function moveMemory(change: Change, from: string, to: string): Promise<void> {
  if (!(await exists(to))) {
    await change.move(from, to);
    return;
  }
  const real = await fsp.realpath(to).catch(() => null);
  const source = await fsp.realpath(from).catch(() => null);
  if (real === null || real === source) {
    // One of the two is only a link to the other (or to nowhere). The notes themselves are never set aside.
    if (real !== null && (await isLink(from)) && !(await linkChain(to)).includes(from)) return change.setAside(from);
    await change.setAside(to);
    await change.move(from, to);
    return;
  }
  if (source) await mergeMemory(change, source, real);
  // A link itself holds nothing; real notes that were merged stay recoverable.
  await change.setAside(from);
}

async function copyAll(library: ClaudeLibrary, change: Change, project: Project, plan: CarryPlan): Promise<void> {
  const { request, from, to } = plan;
  const source = await library.memoryFolder(project.id);
  const memory = path.join(library.projectFolder(folderName(plan.memoryRoot)), 'memory');
  if (await isFolder(source)) {
    const relation = await memoryRelation(library, project.id, folderName(plan.memoryRoot));
    const here = path.join(library.projectFolder(project.id), 'memory');
    if (relation === 'source links') {
      // The notes live in the new folder already, so the old one gets the copy.
      await change.setAside(here);
      await change.copy(source, here);
    } else if (relation !== 'one') {
      const current = await fsp.realpath(memory).catch(() => null);
      if (relation === 'target links' || (current === null && (await exists(memory)))) await change.setAside(memory);
      if (await exists(memory)) await mergeMemory(change, source, current ?? memory);
      else await change.copy(source, memory);
    }
    if (plan.notesWithOldPath && request.updatePaths && from) await updatePaths(change, memory, from, to);
  }
  if (request.conversations) {
    await copyConversations(library, change, project.id, folderName(to), request.scratchpads);
    for (const one of below(library, project)) {
      await copyConversations(library, change, one.id, folderName(path.join(to, path.relative(from ?? '', one.folder ?? ''))), request.scratchpads);
    }
  }
  if (request.settings && from) {
    const config = await readConfig(library.at.configFile);
    const ours = settingsOf(config, from);
    const settings = shareableSettings(ours?.settings ?? {});
    if (Object.keys(settings).length) await change.settings(library.at.configFile, keyFor(config, to, ours?.key), (current) => mergeSettings(settings, current));
  }
}

async function share(library: ClaudeLibrary, change: Change, project: Project, plan: CarryPlan): Promise<void> {
  const source = await library.memoryFolder(project.id);
  const link = path.join(library.projectFolder(folderName(plan.memoryRoot)), 'memory');
  if ((await memoryRelation(library, project.id, folderName(plan.memoryRoot))) !== 'separate') throw new Error('These two folders already share one memory.');
  if (await exists(link)) {
    const theirs = await fsp.realpath(link).catch(() => null);
    if (theirs) await mergeMemory(change, theirs, source);
    await change.setAside(link);
  }
  await change.link(source, link);
}

/**
 * Adds one memory folder's notes to another. A note with the same name but
 * different content is kept under a new name, and the two lists are joined.
 * Returns how many files were written, and how many were there already.
 */
export async function mergeMemory(change: Change, from: string, into: string): Promise<{ added: number; kept: number }> {
  const tally = { added: 0, kept: 0 };
  const renamed = new Map<string, string>();
  const visit = async (folder: string): Promise<void> => {
    for (const entry of await listFolder(path.join(from, folder))) {
      const relative = path.join(folder, entry.name);
      if (relative === INDEX) continue;
      if (entry.isDirectory()) {
        await visit(relative);
        continue;
      }
      const source = path.join(from, relative);
      let target = path.join(into, relative);
      if (await exists(target)) {
        if (await sameContent(source, target)) {
          tally.kept++;
          continue;
        }
        target = await freeName(target);
        renamed.set(relative.replaceAll('\\', '/'), path.relative(into, target).replaceAll('\\', '/'));
      }
      await change.copy(source, target);
      tally.added++;
    }
  };
  await visit('');

  const list = await fsp.readFile(path.join(from, INDEX), 'utf8').catch(() => '');
  if (!list.trim()) return tally;
  const target = path.join(into, INDEX);
  const current = await fsp.readFile(target, 'utf8').catch(() => '');
  const have = new Set(current.split('\n').map((line) => line.trim()));
  const added = list
    .split('\n')
    .map((line) => line.replace(/\]\(([^)]+)\)/g, (whole, file: string) => (renamed.has(file) ? `](${renamed.get(file)})` : whole)))
    .filter((line) => line.trim() && !have.has(line.trim()) && !/^#\s/.test(line));
  if (added.length) await change.lines(target, (line) => line, { added });
  else tally.kept++;
  return tally;
}

async function updatePaths(change: Change, memory: string, from: string, to: string): Promise<void> {
  const real = await fsp.realpath(memory).catch(() => memory);
  const visit = async (folder: string): Promise<void> => {
    for (const entry of await listFolder(folder)) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && /\.(md|txt)$/i.test(entry.name)) {
        await change.lines(file, (line) => replaceFolder(line, from, to).text);
      }
    }
  };
  await visit(real);
}

/** Copies conversations under new ids, so that the two projects never write to the same one. */
async function copyConversations(library: ClaudeLibrary, change: Change, oldId: string, newId: string, scratchpads: boolean): Promise<void> {
  const from = library.projectFolder(oldId);
  const to = library.projectFolder(newId);
  for (const { sessionId } of library.conversations(oldId)) {
    const copyId = randomUUID();
    const file = path.join(to, `${copyId}.jsonl`);
    await change.create(file, (at) => copyTranscript(path.join(from, `${sessionId}.jsonl`), at, sessionId, copyId));
    const side = path.join(from, sessionId);
    if (await isFolder(side)) {
      const target = path.join(to, copyId);
      await change.create(target, async (at) => {
        await fsp.cp(side, at, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
        for (const entry of await fsp.readdir(at, { recursive: true })) {
          if (entry.endsWith('.jsonl')) await copyTranscript(path.join(side, entry), path.join(at, entry), sessionId, copyId);
        }
      }, { with: file });
    }
    const undo = path.join(library.at.configDir, 'file-history', sessionId);
    if (await isFolder(undo)) await change.copy(undo, path.join(library.at.configDir, 'file-history', copyId), { with: file });
    if (!scratchpads) continue;
    for (const root of library.at.tempRoots) {
      const pairs: [string, string][] = [
        [path.join(root, oldId, sessionId, 'scratchpad'), path.join(root, newId, copyId, 'scratchpad')],
        [path.join(root, 's', shortScratchpadName(sessionId), 'scratchpad'), path.join(root, 's', shortScratchpadName(copyId), 'scratchpad')],
      ];
      for (const [source, target] of pairs) if (await isFolder(source)) await change.copy(source, target, { with: file });
    }
  }
}

/** Prompts recalled with the up arrow are kept by folder in one shared file. */
async function moveHistory(library: ClaudeLibrary, change: Change, from: string, to: string): Promise<void> {
  const file = path.join(library.at.configDir, 'history.jsonl');
  if (!(await exists(file))) return;
  await change.lines(file, (line) => {
    const project = /"project":("(?:[^"\\]|\\.)*")/.exec(line);
    if (!project?.[1]) return line;
    const folder = JSON.parse(project[1]) as string;
    if (!isInside(folder, from)) return line;
    return line.replace(project[0], () => `"project":${JSON.stringify(keyLike(path.join(to, path.relative(from, folder)), folder))}`);
  }, { lock: true });
}

/** Takes a note, a conversation or a whole project out of Claude's reach. It stays in the activity's folder until that is removed. */
export async function removeItem(library: ClaudeLibrary, journal: Journal, projectId: string, item: { note: string } | { session: string } | 'project'): Promise<Outcome> {
  const project = library.project(projectId);
  if (item === 'project') {
    if ((await library.runningIn(projectId)).length) throw new Error(`Claude Code is open in ${project.name}. Close it first.`);
    if ((await library.readersOf(projectId)).length) throw new Error('Other projects read this memory. Give them a copy of their own first.');
    const places = [library.projectFolder(projectId), ...library.at.tempRoots.map((root) => path.join(root, projectId))];
    for (const one of library.conversations(projectId)) places.push(path.join(library.at.configDir, 'file-history', one.sessionId), ...library.scratchpads(projectId, one.sessionId).filter((folder) => path.basename(path.dirname(path.dirname(folder))) === 's'));
    const { id } = await journal.run(`Everything about ${project.name} removed`, project.folder ?? project.id, async (change) => {
      for (const one of places) if (await exists(one)) await change.setAside(one);
    });
    library.forget();
    return { title: `${project.name} removed`, detail: 'Its notes, conversations and scratchpad files.', activityId: id };
  }
  if ('note' in item) {
    const note = library.notes(projectId).find((one) => one.file === item.note);
    if (!note) throw new Error('That note is no longer there.');
    const memory = await library.memoryFolder(projectId);
    const { id } = await journal.run(`Note removed: ${note.title}`, `From ${project.name}.`, async (change) => {
      const list = path.join(memory, INDEX);
      if (note.file !== INDEX && (await exists(list))) await change.lines(list, (line) => (line.includes(`](${note.file})`) ? null : line));
      await change.setAside(note.path);
    });
    library.forget();
    return { title: 'Note removed', detail: note.title, activityId: id, projectId };
  }
  if (!SESSION_ID.test(item.session)) throw new Error('Unknown conversation.');
  const conversation = library.conversation(projectId, item.session);
  if ((await library.running()).some((one) => one.sessionId === item.session)) throw new Error('This conversation is open in Claude Code. Close it first.');
  const scratchpads = library.scratchpads(projectId, item.session);
  const { id } = await journal.run(`Conversation removed: ${conversation.title}`, `From ${project.name}.`, async (change) => {
    const base = path.join(library.projectFolder(projectId), item.session);
    for (const one of [`${base}.jsonl`, base, path.join(library.at.configDir, 'file-history', item.session), ...scratchpads]) if (await exists(one)) await change.setAside(one);
  });
  library.forget();
  return { title: 'Conversation removed', detail: conversation.title, activityId: id, projectId };
}
