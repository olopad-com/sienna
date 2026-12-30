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
import { isDeepStrictEqual } from 'node:util';
import { folderOf, keyFor, keyLike, mergeSettings, readConfig, settingsOf, shareableSettings, type FolderSettings } from './config-file.ts';
import { copyTranscript, hasAllOf } from './copy-transcript.ts';
import { asFiled, canRead, copy, exists, freeName, isFile, isFolder, isOpen, linkChain, listFolder, orIfMissing, sameContent, samePlace, walk, type LeaveOut, type Seen } from './files.ts';
import { copyIds, linkIn, type Change, type Journal } from './journal.ts';
import { statNow, type ClaudeLibrary } from './library.ts';
import { anyCase, folderName, isInside, memoryRoot, replaceFolder, SESSION_ID, shortScratchpadName } from './paths.ts';
import { count } from '../shared/format.ts';
import { countFiles } from '../shared/sorts.ts';
import type { CarryPlan, CarryRequest, Note, Outcome, PlanLine, Problem, Project, Report } from './types.ts';

const INDEX = 'MEMORY.md';
const IS_TEXT = /\.(md|txt)$/i;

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
  // With a link on both sides, the notes are somewhere else: the new folder's link is the one to replace, unless the other one leads through it.
  if ((await isLink(target)) && !(await linkChain(source)).includes(target)) return 'target links';
  return (await isLink(source)) ? 'source links' : 'one';
}

/** Projects in folders below this one, each filed separately by Claude Code. */
function below(library: ClaudeLibrary, project: Project): Project[] {
  const { folder } = project;
  return folder ? library.projects.filter((one) => one.id !== project.id && one.folder && isInside(one.folder, folder)) : [];
}

/** Where the project in a folder below this one goes. */
const folderBelow = (one: Project, from: string | null, to: string): string => path.join(to, path.relative(from ?? '', one.folder ?? ''));

/** Puts the new folder's path where a text names the old one. */
type Rename = (text: string) => string;
const renaming = (from: string | null, to: string): Rename => (text) => (from === null ? text : replaceFolder(text, from, to).text);

/** Where Claude reads the notes of a folder. In a repository, that is its root. */
const memoryOf = (folder: string): string => folderName(memoryRoot(folder));

type Config = Awaited<ReturnType<typeof readConfig>>;
/** What the settings file holds for a folder and for those below it. The shortest comes first: moving up, a folder can take the place of another that has to be gone by then. */
const keysWithin = (config: Config, folder: string): string[] => Object.keys(config.projects ?? {}).filter((key) => isInside(folderOf(key), folder)).sort((a, b) => a.length - b.length);
/** The settings that a copy adds to those the new folders have. */
const settingsToCopy = (config: Config, from: string, to: string): { key: string; settings: FolderSettings }[] =>
  keysWithin(config, from).flatMap((old) => {
    const [folder, settings] = [path.join(to, path.relative(from, folderOf(old))), shareableSettings(config.projects?.[old] ?? {})];
    const into = settingsOf(config, folder)?.settings;
    return Object.keys(settings).length && !isDeepStrictEqual(mergeSettings(settings, into), into) ? [{ key: keyFor(config, folder, old), settings }] : [];
  });

/** What comes along of one project: of the one that was chosen, or of one in a folder below it. */
interface Part { notes: Note[]; /** Pictures and the like, kept among the notes. */ others: number; conversations: number; files: number; /** What an earlier copy brought there. */ before: number }

async function partOf(library: ClaudeLibrary, request: CarryRequest, id: string, newId: string, memoryId: string, rename: Rename): Promise<Part> {
  const [notes, conversations, files] = [library.notes(id), library.conversations(id), await library.files(id)];
  if (request.mode !== 'copy') return { notes, others: 0, conversations: conversations.length, files: countFiles(files), before: 0 };
  const wanted = request.notes ? notes : [];
  const [fresh, talks] = await Promise.all([request.notes ? notesToCopy(library, id, memoryId, rename) : null, request.conversations ? conversationsToCopy(library, id, newId) : null]);
  const coming = wanted.filter((one) => fresh === null || fresh.has(one.file));
  const names = new Set(notes.map((one) => one.file));
  const lacking = talks && request.scratchpads ? await scratchToAdd(library, id, newId, talks.there) : [];
  return {
    notes: coming, others: [...(fresh ?? [])].filter((one) => !names.has(one)).length, conversations: talks?.fresh.size ?? 0,
    files: request.scratchpads ? countFiles(files.filter((one) => talks?.fresh.has(one.sessionId))) + lacking.reduce((sum, one) => sum + one.files, 0) : 0,
    before: wanted.length - coming.length + (talks?.there.size ?? 0),
  };
}

/** The project that is in a folder already, if it is another one. */
const projectIn = (library: ClaudeLibrary, project: Project, folder: string): Project | undefined =>
  library.projects.find((one) => one !== project && one.id === library.idOf(folder));

export async function planCarry(library: ClaudeLibrary, asked: CarryRequest): Promise<CarryPlan> {
  const project = library.project(asked.projectId);
  const to = await asFiled(asked.to);
  const root = memoryRoot(to);
  const from = project.folder;
  const problems: Problem[] = [];
  const lines: PlanLine[] = [];
  const stop = (text: string): void => void problems.push({ level: 'stop', text });
  const note = (text: string): void => void problems.push({ level: 'note', text });

  // `App` and `app` on macOS and Windows.
  const respelled = folderName(to) !== project.id && ((await samePlace(library.projectFolder(project.id), library.projectFolder(folderName(to)))) || (from !== null && (await samePlace(from, to))));
  const relation = respelled ? 'separate' : await memoryRelation(library, project.id, folderName(root));
  const sameMemory = relation !== 'separate';
  const linked = relation === 'source links' || relation === 'target links';
  const request: CarryRequest & { notes: boolean } = { ...asked, to, notes: asked.mode !== 'copy' || (asked.notes ?? !linked) };

  const target = projectIn(library, project, root);
  const targetHere = projectIn(library, project, to);
  const notes = library.notes(project.id);
  const nested = request.mode === 'share' ? [] : below(library, project);
  const sessions = library.conversations(project.id);
  const nameOf = (id: string): string => library.projects.find((one) => one.id === id)?.name ?? id;
  const copying = request.mode === 'copy';
  const rename = renaming(from, to);

  if (!(await isFolder(to))) stop('That folder does not exist. Create or rename it first, then choose it here.');
  else if (from === to || folderName(to) === project.id) stop('That is the folder this project is already filed under.');
  if (request.mode === 'move' && !from) note('Sienna could not tell which folder this project came from, so settings kept by folder stay where they are.');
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
  if (project.memoryLink?.broken && request.notes) note('This project shares its memory with one that is no longer there, so there are no notes to take along.');
  if (project.memoryFrom && project.memoryFrom !== folderName(root)) note(`Claude reads the notes of ${nameOf(project.memoryFrom)} here, because this folder is part of its repository. They stay there.`);
  if (root !== to && request.notes) note(`Claude reads memory from the root of a repository, so the notes are filed under ${root}.`);

  if (sameMemory && request.mode === 'share') stop('These two folders already share one memory.');
  else if (relation === 'one' && notes.length && request.notes) note('Claude already reads the same notes in both folders, so they stay where they are.');
  else if (relation === 'source links' && request.mode === 'move') note('The two folders share one memory today, so the notes are in the new one already.');
  else if (linked && copying && notes.length) {
    note(request.notes ? 'The two folders share one memory today. Copying the notes ends that: each folder gets its own from now on.' : 'The two folders share one memory, and go on sharing it.');
  }

  const others = new Set(sessions.map((one) => one.cwd).filter((cwd) => cwd !== null && cwd !== from && folderName(cwd) === project.id));
  if (others.size && (request.mode === 'move' || (copying && request.conversations))) note(`Claude Code files ${[...others].join(' and ')} in the same place as this project, so its conversations come along.`);

  let changing: Note[] = [];
  let before = 0;
  if (request.mode === 'share') {
    if (!notes.length) stop('This project has no notes to share.');
    lines.push({ what: `${count(notes.length, 'note')} shared`, short: count(notes.length, 'note'), detail: 'Both folders read and write the same memory. A note added in one appears in the other.' });
    const other = target?.memoryLink && !target.memoryLink.broken && target.memoryLink.projectId !== project.id ? target.memoryLink.projectId : null;
    if (target?.notes && !sameMemory) {
      const theirs = await library.memoryFolder(target.id);
      const joined = await notesToAdd(theirs, await library.memoryFolder(project.id), renaming(to, from ?? to));
      if (other !== null) note(`${target.name} shares the memory of ${nameOf(other)} today. That ends, and those notes are added to the shared memory.`);
      if (joined.size) lines.push({ what: `${count(joined.size, 'note')} joined`, detail: other === null ? `${target.name} already has notes of its own. They are added to the shared memory.` : `Of ${nameOf(other)}, which keeps its own.` });
    }
  } else {
    const verb = copying ? 'copied' : 'moved';
    const ours = await partOf(library, request, project.id, folderName(to), folderName(root), rename);
    before = ours.before;
    changing = pathsMayChange(relation, request.mode) ? ours.notes : [];
    if (ours.notes.length && relation !== 'one' && (copying || relation !== 'source links')) lines.push({ what: `${count(ours.notes.length, 'note')} ${verb}`, short: count(ours.notes.length, 'note'), detail: target?.notes && !sameMemory ? `Added to the ${count(target.notes, 'note')} already there. Nothing is overwritten.` : 'Claude reads them at the start of the next session.' });
    if (ours.others) lines.push({ what: `${count(ours.others, 'other file')} ${verb}`, short: count(ours.others, 'other file'), detail: 'Kept among the notes.' });
    if (ours.conversations) lines.push({ what: `${count(ours.conversations, 'conversation')} ${verb}`, short: count(ours.conversations, 'conversation'), detail: copying ? 'Each copy gets an id of its own, so the originals stay as they are.' : 'You can resume them from the new folder.' });
    if (ours.files) lines.push({ what: `${count(ours.files, 'scratchpad file')} ${verb}`, short: count(ours.files, 'scratchpad file'), detail: 'They stay in the temp folder, under the new name.' });
    for (const one of nested) {
      const folder = folderBelow(one, from, to);
      const memory = memoryRoot(folder);
      const part = await partOf(library, request, one.id, folderName(folder), folderName(memory), rename);
      const reads = one.memoryLink?.projectId === project.id;
      if (!reads) before += part.before;
      if (!reads && !one.memoryLink) changing = [...changing, ...part.notes];
      const what = [part.conversations && count(part.conversations, 'conversation'), !reads && part.notes.length && count(part.notes.length, 'note'), !reads && part.others && count(part.others, 'other file'), part.files && !part.conversations && count(part.files, 'scratchpad file')].filter(Boolean);
      if (!what.length) continue;
      const name = path.relative(from ?? '', one.folder ?? '');
      lines.push({ what: `${name} ${verb} too`, short: name, detail: `${new Intl.ListFormat('en').format(what as string[])}, filed under ${folder}${memory !== folder && !reads && part.notes.length ? `. Claude reads the notes from the root of the repository, ${memory}` : ''}` });
    }
    if (before && lines.length) note(`An earlier copy brought ${count(before, 'note or conversation', 'notes and conversations')} there. ${before === 1 ? 'It stays as it is' : 'They stay as they are'} now.`);
    if (from && request.settings) {
      const config = await readConfig(library.at.configFile).catch(() => null);
      if (!config) stop('~/.claude.json could not be read, so settings kept by folder can’t come along. Untick them to go on.');
      else if ((copying ? settingsToCopy(config, from, to) : keysWithin(config, from)).length) {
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
    const texts = await Promise.all(changing.map((one) => fsp.readFile(one.path, 'utf8').catch(() => '')));
    notesWithOldPath = texts.filter((text) => rename(text) !== text).length;
    if (notesWithOldPath && request.updatePaths) lines.push({ what: `Folder updated in ${count(notesWithOldPath, 'note')}`, detail: `${from} becomes ${to} where a note mentions it.` });
  }
  if (!lines.length && !problems.some((one) => one.level === 'stop')) stop(before ? 'All of this is in the new folder already.' : 'With these choices, nothing would come along.');

  return {
    request, from, to, memory: linked ? 'linked' : relation === 'one' ? 'one' : 'apart', memoryRoot: root, lines, problems, notesWithOldPath,
    alreadyThere: { notes: sameMemory ? 0 : (target?.notes ?? 0), conversations: targetHere?.conversations ?? 0 },
  };
}

export async function carry(library: ClaudeLibrary, journal: Journal, asked: CarryRequest, report: Report = () => undefined): Promise<Outcome> {
  const plan = await planCarry(library, asked);
  const { request } = plan;
  const blocked = plan.problems.find((one) => one.level === 'stop');
  if (blocked) throw new Error(blocked.text);
  const project = library.project(request.projectId);
  const title = { move: `${project.name} moved to ${path.basename(plan.to)}`, copy: `${project.name}${request.conversations && !request.notes ? '’s conversations' : ''} copied to ${path.basename(plan.to)}`, share: `${path.basename(plan.to)} now shares ${project.name}’s memory` }[request.mode];
  const detail = plan.lines.map(({ what }, i) => (i ? what.replace(/^Folder/, 'folder') : what)).join(', ');

  const left: string[] = [];
  const unread: LeaveOut = (at) => void left.push(at);
  const folders = [plan.to, ...(request.mode === 'share' ? [] : below(library, project).map((one) => folderBelow(one, plan.from, plan.to)))];
  const { id } = await journal.run(title, `${plan.from ?? project.id} → ${plan.to}. ${detail}.`, async (change) => {
    if (request.mode === 'share') await share(library, change, project, plan);
    else if (request.mode === 'move') await moveAll(library, change, project, plan, unread);
    else await copyAll(library, change, project, plan, unread, report);
  }, folders);
  const folder = request.mode === 'share' ? plan.memoryRoot : plan.to;
  const projectId = projectIn(library, project, folder)?.id ?? folderName(folder);
  for (const one of folders) library.remember(one);
  library.forget();
  const without = left.length ? `${count(left.length, 'file or folder', 'files or folders')} could not be read and ${left.length === 1 ? 'was' : 'were'} left out: ${left[0]}${left.length > 1 ? ' and others' : ''}` : null;
  return { title, detail: without ? `${detail}. ${without}` : detail, lines: plan.lines, ...(without && { left: without }), activityId: id, projectId };
}

async function moveAll(library: ClaudeLibrary, change: Change, project: Project, plan: CarryPlan, unread: LeaveOut): Promise<void> {
  const { from, to } = plan;
  const rename = renaming(from, to);
  const oldMemory = path.join(library.projectFolder(project.id), 'memory');
  const newMemory = path.join(library.projectFolder(folderName(plan.memoryRoot)), 'memory');

  const readers = new Map(await Promise.all([project, ...below(library, project)].map(async ({ id }) => [id, await library.readersOf(id)] as const)));
  await moveProject(library, change, project.id, folderName(to), folderName(plan.memoryRoot), rename, unread);
  const moved = [{ ids: readers.get(project.id) ?? [], oldMemory, newMemory }];
  for (const one of below(library, project)) {
    const folder = folderBelow(one, from, to);
    await moveProject(library, change, one.id, folderName(folder), memoryOf(folder), rename, unread);
    moved.push({ ids: readers.get(one.id) ?? [], oldMemory: path.join(library.projectFolder(one.id), 'memory'), newMemory: path.join(library.projectFolder(memoryOf(folder)), 'memory') });
  }
  // Links hold a full path, so every project that shares one of these memories has to be told where it went.
  const newNames = new Map([[project.id, folderName(to)], ...below(library, project).map((one) => [one.id, folderName(folderBelow(one, from, to))] as const)]);
  for (const one of moved) {
    for (const id of one.ids) {
      const link = path.join(library.projectFolder(newNames.get(id) ?? id), 'memory');
      if (link === one.newMemory || one.newMemory === one.oldMemory) continue;
      // Whoever reads it through another project stays connected with that one.
      if ((await linkChain(link))[0] === one.oldMemory) await change.link(one.newMemory, link);
    }
  }
  if (plan.notesWithOldPath && plan.request.updatePaths) {
    // Through a link, a folder below would lead to the notes of another project.
    const [first, ...rest] = new Set(moved.map((one) => one.newMemory));
    await updatePaths(change, first ?? newMemory, rename);
    for (const one of rest) if (!(await isLink(one))) await updatePaths(change, one, rename);
  }
  if (from && plan.request.settings) {
    const { configFile } = library.at;
    for (const key of keysWithin(await readConfig(configFile), from)) {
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
async function moveProject(library: ClaudeLibrary, change: Change, oldId: string, newId: string, memoryId: string, rename: Rename, unread: LeaveOut): Promise<void> {
  const from = library.projectFolder(oldId);
  const to = library.projectFolder(newId);
  if (await renameOnly(change, from, to)) {
    // Both names lead to one folder, which has its new name now.
  } else if (memoryId === newId && !(await exists(to))) {
    await change.move(from, to);
  } else {
    // A worktree reads the memory of its repository, which then stays where it is.
    const stays = memoryId === oldId;
    if (!stays && (await exists(path.join(from, 'memory')))) await moveMemory(change, path.join(from, 'memory'), path.join(library.projectFolder(memoryId), 'memory'), rename);
    await tellApart(library, change, oldId, newId, unread);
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
  // One that can't be read stops the move. It must not be said to have been moved.
  for (const entry of await fsp.readdir(from, { withFileTypes: true }).catch(orIfMissing([]))) {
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

/** One conversation in two places, and one of them only goes further: that one stays. */
async function joinConversation(change: Change, source: string, target: string): Promise<void> {
  const [ours, theirs] = await Promise.all([fsp.stat(source), fsp.stat(target)]);
  if (ours.size <= theirs.size) return change.setAside(source);
  await change.setAside(target);
  await change.move(source, target);
}

/**
 * Conversations that went on in both places, as after copying a project by
 * hand. Before the two projects are joined, ours gets an id of its own, and so
 * does everything that belongs to it.
 */
async function tellApart(library: ClaudeLibrary, change: Change, oldId: string, newId: string, unread: LeaveOut): Promise<void> {
  const from = library.projectFolder(oldId);
  for (const { name } of await listFolder(from)) {
    const sessionId = name.slice(0, -6);
    const [file, theirs] = [path.join(from, name), path.join(library.projectFolder(newId), name)];
    if (!name.endsWith('.jsonl') || !SESSION_ID.test(sessionId) || !(await isFile(theirs))) continue;
    const [a, b] = await Promise.all([fsp.stat(file), fsp.stat(theirs)]);
    if (await sameContent(file, theirs, Math.min(a.size, b.size))) continue;
    const copyId = randomUUID();
    const places = besides(library, oldId, copyId);
    const pads = library.at.tempRoots.map((root) => path.join(root, oldId));
    // The scratchpad has the project in its path, and is moved. The rest is found by the id alone: the other one needs it, too.
    const folders = besides(library, oldId, sessionId).flatMap((one, i): [string, string][] => (pads.some((pad) => isInside(one, pad)) ? [] : [[one, places[i] as string]]));
    await copyTalk(change, { file, to: path.join(from, `${copyId}.jsonl`), sessionId, copyId, folders }, unread);
    for (const pad of pads) if (await exists(path.join(pad, sessionId))) await change.move(path.join(pad, sessionId), path.join(pad, copyId));
    for (const one of [file, path.join(from, sessionId)]) if (await exists(one)) await change.setAside(one);
  }
}

async function moveMemory(change: Change, from: string, to: string, rename: Rename): Promise<void> {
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
  if (source) await mergeMemory(change, source, real, { rename });
  // A link itself holds nothing; real notes that were merged stay recoverable.
  await change.setAside(from);
}

async function copyAll(library: ClaudeLibrary, change: Change, project: Project, plan: CarryPlan, unread: LeaveOut, report: Report): Promise<void> {
  const { request, from, to } = plan;
  const rename = renaming(from, to);
  const memory = path.join(library.projectFolder(folderName(plan.memoryRoot)), 'memory');
  const nested = below(library, project).map((one) => ({ one, folder: folderBelow(one, from, to) }));
  if (request.notes) {
    await copyMemory(library, change, project.id, folderName(plan.memoryRoot), rename, request.updatePaths, unread);
    for (const { one, folder } of nested) {
      const link = path.join(library.projectFolder(folderName(folder)), 'memory');
      if (one.memoryLink?.projectId !== project.id) await copyMemory(library, change, one.id, memoryOf(folder), rename, request.updatePaths, unread);
      else if (link !== memory && !(await exists(link)) && (await isFolder(memory))) await change.link(memory, link);
    }
  }
  if (request.conversations) await copyConversations(library, change, [{ oldId: project.id, newId: folderName(to) }, ...nested.map(({ one, folder }) => ({ oldId: one.id, newId: folderName(folder) }))], request.scratchpads, unread, report);
  if (request.settings && from) {
    for (const { key, settings } of settingsToCopy(await readConfig(library.at.configFile), from, to)) await change.settings(library.at.configFile, key, (current) => mergeSettings(settings, current));
  }
}

/** Gives another project notes of its own, the same as this one's. */
async function copyMemory(library: ClaudeLibrary, change: Change, oldId: string, newId: string, rename: Rename, update: boolean, unread: LeaveOut): Promise<void> {
  const source = await library.memoryFolder(oldId);
  if (!(await isFolder(source))) return;
  const [here, memory] = [oldId, newId].map((id) => path.join(library.projectFolder(id), 'memory')) as [string, string];
  const relation = await memoryRelation(library, oldId, newId);
  if (relation === 'source links') {
    // The notes live in the new folder already, so the old one gets the copy.
    await change.setAside(here);
    await change.copy(source, here, {}, unread);
  } else if (relation !== 'one') {
    const current = await fsp.realpath(memory).catch(() => null);
    if (relation === 'target links' || (current === null && (await exists(memory)))) await change.setAside(memory);
    if (await exists(memory)) return void (await mergeMemory(change, source, current ?? memory, { rename, unread, update }));
    await change.copy(source, memory, {}, unread);
    if (update) await updatePaths(change, memory, rename);
  }
}

async function share(library: ClaudeLibrary, change: Change, project: Project, plan: CarryPlan): Promise<void> {
  const source = await library.memoryFolder(project.id);
  const link = path.join(library.projectFolder(folderName(plan.memoryRoot)), 'memory');
  if ((await memoryRelation(library, project.id, folderName(plan.memoryRoot))) !== 'separate') throw new Error('These two folders already share one memory.');
  if (await exists(link)) {
    const theirs = await fsp.realpath(link).catch(() => null);
    if (theirs) await mergeMemory(change, theirs, source, { rename: renaming(plan.to, plan.from ?? plan.to) });
    await change.setAside(link);
  }
  await change.link(source, link);
}

/** Where one file among the notes goes in another memory folder. */
interface NotePlace { source: string; relative: string; at: string; /** It is there already. */ here: boolean; /** The folder that keeps anything from being added there. */ locked: string | null }

const lockAt = async (at: string): Promise<string | null> => ((await isOpen(at)) ? null : at);

/** The first of `plan.md`, `plan-2.md` and so on that is free or fits: what was added beside another one before is found again. */
async function placeOf(target: string, fits: (at: string) => Promise<boolean>): Promise<{ at: string; here: boolean }> {
  const { dir, name, ext } = path.parse(target);
  for (let n = 1, at = target; ; at = path.join(dir, `${name}-${++n}${ext}`)) {
    if (!(await exists(at))) return { at, here: false };
    if (await fits(at)) return { at, here: true };
  }
}

/** All but the list of notes. A note that only had the folder in it updated is still the same one. */
async function* placesOf(from: string, into: string, rename: Rename): AsyncGenerator<NotePlace> {
  const isSame = async (source: string, at: string): Promise<boolean> => {
    const [link, other] = await Promise.all([source, at].map((one) => fsp.readlink(one).catch(() => null)));
    if (link !== null && link === other) return true; // Links are copied as links, wherever they lead.
    if (!(await isFile(at))) return false;
    try {
      if (await sameContent(source, at)) return true;
      const [ours, theirs] = await Promise.all((IS_TEXT.test(source) ? [source, at] : []).map((one) => fsp.readFile(one, 'utf8')));
      return ours !== undefined && rename(ours) === theirs;
    } catch {
      return false; // One of them can't be read.
    }
  };
  const visit = async function* (folder: string, there: string, locked: string | null): AsyncGenerator<NotePlace> {
    for (const entry of await listFolder(path.join(from, folder))) {
      const relative = path.join(folder, entry.name);
      if (relative === INDEX && !entry.isDirectory()) continue;
      const [source, target] = [path.join(from, relative), path.join(there, entry.name)];
      if (entry.isDirectory() && (await canRead(source))) {
        const { at, here } = await placeOf(target, isFolder);
        yield* visit(relative, at, here ? await lockAt(at) : locked);
      } else yield { source, relative, locked, ...(await placeOf(target, (one) => isSame(source, one))) };
    }
  };
  yield* visit('', into, await lockAt(into));
}

/** A note's name, the way the list writes it. */
const inList = (relative: string): string => relative.replaceAll('\\', '/');

/** The lines of one list of notes that the other one lacks. `names` says what each note is called there. A note it names already can be described in other words by now. */
async function newLines(from: string, into: string, rename: Rename, names: Map<string, string>): Promise<string[]> {
  const [list, current] = await Promise.all([from, into].map((one) => fsp.readFile(path.join(one, INDEX), 'utf8').catch(() => '')));
  const have = new Set((current ?? '').split('\n').map((line) => line.trim()));
  const named = new Set([...have].map(linkIn));
  named.delete(undefined);
  return (list ?? '')
    .split('\n')
    .map((line) => line.replace(/\]\(([^)]+)\)/g, (whole, file: string) => (names.has(file) ? `](${names.get(file)})` : whole)))
    .filter((line) => line.trim() && !named.has(linkIn(line)) && !have.has(line.trim()) && !have.has(rename(line).trim()) && !/^#\s/.test(line));
}

/**
 * Adds one memory folder's notes to another. A note with the same name but
 * different content is kept under a new name, and the two lists are joined.
 * Two that only differ by the folder, as `rename` puts it, are the same note.
 * With `update`, those that are added get the new one. Returns how many files
 * were written, how many were there already, and whether the list got more lines.
 */
export async function mergeMemory(change: Change, from: string, into: string, { leaveOut, unread, rename = (text) => text, update = false }: { leaveOut?: LeaveOut; unread?: LeaveOut; rename?: Rename; update?: boolean } = {}): Promise<{ added: number; kept: number; listed: boolean }> {
  const tally = { added: 0, kept: 0, listed: false };
  const names = new Map<string, string>();
  for await (const { source, relative, at, here, locked } of placesOf(from, into, rename)) {
    names.set(inList(relative), inList(path.relative(into, at)));
    if (here) tally.kept++;
    else if (locked && leaveOut) leaveOut(locked);
    else {
      await change.copy(source, at, {}, unread);
      if (update && IS_TEXT.test(at) && !(await isLink(at)) && (await isFile(at))) await change.lines(at, rename);
      tally.added++;
    }
  }
  const list = path.join(from, INDEX);
  if (unread && (await exists(list)) && !(await canRead(list))) unread(list);
  if (!(await fsp.readFile(list, 'utf8').catch(() => '')).trim()) return tally;
  const [target, added, locked] = [path.join(into, INDEX), await newLines(from, into, rename, names), await lockAt(into)];
  if (!added.length) tally.kept++;
  else if (leaveOut && (locked || ((await exists(target)) && !(await isFile(target) && (await canRead(target)))))) leaveOut(locked ?? target);
  else tally.listed = await change.lines(target, (line) => line, { added: update ? added.map(rename) : added });
  return tally;
}

/** Which notes a copy would add to those another project has. Null when it has none of its own, so that all of them come. */
async function notesToCopy(library: ClaudeLibrary, oldId: string, newId: string, rename: Rename): Promise<Set<string> | null> {
  const from = await library.memoryFolder(oldId);
  const into = await fsp.realpath(path.join(library.projectFolder(newId), 'memory')).catch(() => null);
  return into === null || into === from ? null : notesToAdd(from, into, rename);
}

async function notesToAdd(from: string, into: string, rename: Rename): Promise<Set<string>> {
  const added = new Set<string>();
  const names = new Map<string, string>();
  for await (const { relative, at, here } of placesOf(from, into, rename)) {
    names.set(inList(relative), inList(path.relative(into, at)));
    if (!here) added.add(inList(relative));
  }
  const list = path.join(from, INDEX);
  return (await newLines(from, into, rename, names)).length || ((await exists(list)) && !(await canRead(list))) ? added.add(INDEX) : added;
}

async function updatePaths(change: Change, memory: string, rename: Rename): Promise<void> {
  const real = await fsp.realpath(memory).catch(() => memory);
  const visit = async (folder: string): Promise<void> => {
    for (const entry of await listFolder(folder)) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && IS_TEXT.test(entry.name) && (await canRead(file))) await change.lines(file, rename);
    }
  };
  await visit(real);
}

/** Everything else a conversation has, by its id: in the project, in the data folder and in each temp folder. */
const besides = (library: ClaudeLibrary, project: string, session: string): string[] => [
  path.join(library.projectFolder(project), session),
  path.join(library.at.configDir, 'file-history', session),
  ...library.at.tempRoots.flatMap((root) => [path.join(root, project, session, 'scratchpad'), path.join(root, 's', shortScratchpadName(session), 'scratchpad')]),
];

/** Answers of `hasAllOf`, which reads both conversations from start to end. */
const compared = new Map<string, boolean>();

/**
 * The conversations that another project lacks, with the id each copy gets, and
 * those that are there, with the id they have. A copy keeps the moment it
 * began, so it is found again under any id, also after its project was moved.
 */
async function conversationsToCopy(library: ClaudeLibrary, oldId: string, newId: string): Promise<{ fresh: Map<string, string>; there: Map<string, string> }> {
  const ids = new Set(library.conversations().map((one) => one.sessionId));
  const [fresh, there] = [new Map<string, string>(), new Map<string, string>()];
  for (const { sessionId, started } of library.conversations(oldId)) {
    const source = path.join(library.projectFolder(oldId), `${sessionId}.jsonl`);
    const isComplete = async (id: string): Promise<boolean> => {
      const copy = path.join(library.projectFolder(newId), `${id}.jsonl`);
      if (!(await isFile(copy))) return false;
      const key = JSON.stringify(await Promise.all([source, copy].map(async (one) => [one, await fsp.stat(one).then((stat) => [stat.size, stat.mtimeMs])])));
      const complete = compared.get(key) ?? (await hasAllOf(source, copy, sessionId, id).catch(() => false));
      compared.set(key, complete);
      return complete;
    };
    const isFree = async (id: string): Promise<boolean> =>
      !ids.has(id) && !(await Promise.all([path.join(library.projectFolder(newId), `${id}.jsonl`), ...besides(library, newId, id)].map(exists))).some(Boolean);
    const all = copyIds(sessionId, newId);
    let [found, next]: [string | undefined, string | undefined] = [undefined, undefined];
    for (const id of new Set([...all, ...library.conversations(newId).filter((one) => one.started === started).map((one) => one.sessionId)])) if (found === undefined && (await isComplete(id))) found = id;
    if (found === undefined) for (const id of all) if (next === undefined && (await isFree(id))) next = id;
    if (found === undefined) fresh.set(sessionId, next ?? randomUUID());
    else there.set(sessionId, found);
  }
  return { fresh, there };
}

/** Scratchpad files that a copy made earlier lacks, as when they were left out then. What can't be read is not offered again each time. */
async function scratchToAdd(library: ClaudeLibrary, oldId: string, newId: string, there: Map<string, string>): Promise<{ from: string; to: string; bytes: number; files: number; with: string }[]> {
  const lacking: Awaited<ReturnType<typeof scratchToAdd>> = [];
  const all = async (folder: string) => walk(folder, { bundle: true }).then(({ files, bundles }) => [...files, ...bundles]);
  for (const [sessionId, copyId] of there) {
    const places = besides(library, newId, copyId);
    for (const [i, folder] of besides(library, oldId, sessionId).entries()) {
      if (i < 2 || folder === places[i] || !(await isFolder(folder))) continue;
      const have = new Set((await all(places[i] as string)).map((one) => one.file));
      for (const one of await all(folder)) if (!have.has(one.file) && (await canRead(one.path))) lacking.push({ from: one.path, to: path.join(places[i] as string, ...one.file.split('/')), bytes: one.bytes, files: 'files' in one ? one.files : 1, with: path.join(library.projectFolder(newId), `${copyId}.jsonl`) });
    }
  }
  return lacking;
}

/** A conversation to be copied under another id, and the folders that belong to it, its own one first. */
interface Talk { file: string; to: string; sessionId: string; copyId: string; folders: [from: string, to: string][] }

async function copyTalk(change: Change, { file, to, sessionId, copyId, folders }: Talk, unread: LeaveOut, seen?: Seen): Promise<void> {
  if (!(await canRead(file))) return unread(file);
  await change.create(to, (at) => copyTranscript(file, at, sessionId, copyId, seen));
  for (const [i, [from, target]] of folders.entries()) {
    if (!(await isFolder(from))) continue;
    if (i > 0) await change.copy(from, target, { with: to }, unread, seen);
    else if (!(await canRead(from))) unread(from);
    else await change.create(target, async (at) => {
      await copy(from, at, unread, seen);
      // Never through a link: that would write to what it leads to.
      for (const { file: entry, link } of (await walk(at)).files) {
        if (link !== null || !entry.endsWith('.jsonl')) continue;
        await fsp.rm(path.join(at, entry));
        await copyTranscript(path.join(from, entry), path.join(at, entry), sessionId, copyId);
      }
    }, { with: to });
  }
}

/** Copies conversations under new ids, so that the two projects never write to the same one. */
async function copyConversations(library: ClaudeLibrary, change: Change, projects: { oldId: string; newId: string }[], scratchpads: boolean, unread: LeaveOut, report: Report): Promise<void> {
  const talks: Talk[] = [];
  const files: Awaited<ReturnType<typeof scratchToAdd>> = [];
  const fileOf = (id: string, copyId: string): string => path.join(library.projectFolder(id), `${copyId}.jsonl`);
  let [done, total] = [0, 0];
  for (const { oldId, newId } of projects) {
    const { fresh, there } = await conversationsToCopy(library, oldId, newId);
    for (const [sessionId, copyId] of fresh) {
      const [file, places] = [fileOf(oldId, sessionId), besides(library, newId, copyId)];
      const folders = besides(library, oldId, sessionId).flatMap((one, i): [string, string][] => (i < 2 || scratchpads ? [[one, places[i] as string]] : []));
      total += statNow(file)?.size ?? 0;
      for (const [from] of folders) if (await isFolder(from)) total += (await walk(from)).files.reduce((sum, { bytes }) => sum + bytes, 0);
      talks.push({ file, to: fileOf(newId, copyId), sessionId, copyId, folders });
    }
    if (scratchpads) files.push(...(await scratchToAdd(library, oldId, newId, there)));
  }
  for (const { bytes } of files) total += bytes;
  const seen = (task: string): Seen => (bytes) => report({ task, done: (done = Math.min(total, done + bytes)), total });
  for (const [i, one] of talks.entries()) {
    const more = seen(`Copying conversation ${i + 1} of ${talks.length}`);
    more(0);
    await copyTalk(change, one, unread, more);
  }
  for (const { from, to, with: talk } of files) await change.copy(from, to, { with: talk }, unread, seen('Copying scratchpad files'));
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
