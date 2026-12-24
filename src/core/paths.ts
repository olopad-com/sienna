/**
 * Where Claude Code keeps things, and how it names them.
 *
 * Every rule here was checked against the real CLI (see
 * docs/how-claude-stores-things.md), not inferred from file listings.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSecret } from '../shared/secrets.ts';

export interface Locations {
  /** `~/.claude`, or `CLAUDE_CONFIG_DIR`. */
  configDir: string;
  /** `~/.claude/projects`: one folder per project. */
  projectsDir: string;
  /** `~/.claude.json`: trust, MCP servers and allowed tools per folder. */
  configFile: string;
  /** Temp folders that may hold scratchpads, most likely first. */
  tempRoots: string[];
  homeDir: string;
  /** Where an organisation puts settings that nobody can overrule, when that is not the usual place. */
  managedDir?: string;
}

const LONGEST_NAME = 200;

/** Longer names are cut at 200 characters and end in a hash of the full path. */
function pathHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return Math.abs(hash).toString(36);
}

/** The name of the folder under `projects/` that belongs to a working folder. */
export function folderName(workingFolder: string): string {
  const folder = workingFolder.normalize('NFC');
  const name = folder.replace(/[^a-zA-Z0-9]/g, '-');
  return name.length <= LONGEST_NAME ? name : `${name.slice(0, LONGEST_NAME)}-${pathHash(folder)}`;
}

/** VS Code says `c:\code` where a terminal says `C:\code`. It is one folder, and Sienna writes it in one way. */
export const oneDrive = (folder: string): string => folder.replace(/^[a-z]:(?=[\\/])/, (drive) => drive.toUpperCase());

/** To compare paths and stored names: macOS and Windows don't tell `App` from `app`. */
export const anyCase = (name: string): string => (process.platform === 'linux' ? name : name.toLowerCase());

/** Recent versions file a scratchpad under `s/<12 digits>`, derived from the session id. */
export function shortScratchpadName(sessionId: string): string {
  const digest = createHash('sha256').update(sessionId).digest();
  return (digest.readBigUInt64BE(0) % 1_000_000_000_000n).toString().padStart(12, '0');
}

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function findLocations(env: NodeJS.ProcessEnv = process.env, homeDir = os.homedir()): Locations {
  const custom = env.CLAUDE_CONFIG_DIR?.trim();
  // Either can be a link into a folder of dotfiles. Shared memories hold real paths, so these have to be real too.
  const configDir = realPath(path.resolve(custom || path.join(homeDir, '.claude')));
  // With CLAUDE_CONFIG_DIR set, .claude.json lives inside that folder instead of beside it.
  const configFile = custom ? path.join(configDir, '.claude.json') : path.join(homeDir, '.claude.json');
  return { configDir, projectsDir: realPath(path.join(configDir, 'projects')), configFile, tempRoots: findTempRoots(env), homeDir };
}

export function realPath(folder: string): string {
  try {
    return fs.realpathSync.native(folder);
  } catch {
    return folder; // Not there (yet).
  }
}

function findTempRoots(env: NodeJS.ProcessEnv): string[] {
  const uid = process.getuid?.();
  const leaf = uid === undefined ? 'claude' : `claude-${uid}`;
  const parents = [
    env.CLAUDE_CODE_TMPDIR,
    process.platform === 'darwin' ? '/private/tmp' : undefined,
    os.tmpdir(),
    process.platform === 'win32' ? undefined : '/tmp',
  ];
  const roots: string[] = [];
  const seen = new Set<string>();
  for (const parent of parents) {
    if (!parent) continue;
    // Kept even when it isn't there yet, as a place a restore can write to.
    const real = realPath(path.join(parent, leaf));
    if (seen.has(real)) continue;
    seen.add(real);
    roots.push(real);
  }
  // The first is where Claude Code writes now, so it stays even before it exists.
  return roots.filter((root, i) => i === 0 || fs.existsSync(root));
}

/** True when `child` is `parent` or sits inside it. */
export function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** The real path of a file inside one of these folders, or null for anything else. */
export function allowed(file: string, roots: string[]): string | null {
  // On Windows such a path names another computer, and only asking whether it is there would sign in to that one.
  if (/^[\\/]{2}/.test(file) && !roots.some((root) => isInside(file, root))) return null;
  try {
    const real = fs.realpathSync(file);
    return !isSecret(real) && roots.some((root) => fs.existsSync(root) && isInside(real, fs.realpathSync(root))) ? real : null;
  } catch {
    return null;
  }
}

/**
 * The folder Claude Code files memory under for a working folder: the root of
 * the git repository, and the main checkout when the folder is a worktree.
 * Outside a repository it is the folder itself.
 */
export function memoryRoot(workingFolder: string): string {
  let folder = path.resolve(workingFolder);
  for (;;) {
    const marker = path.join(folder, '.git');
    try {
      const stat = fs.statSync(marker);
      if (stat.isDirectory()) return folder;
      const target = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(marker, 'utf8'))?.[1];
      const main = target && /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(path.resolve(folder, target))?.[1];
      // A submodule also has a .git file, but it is a repository of its own.
      return main || folder;
    } catch {
      // No marker here: look one level up.
    }
    const parent = path.dirname(folder);
    if (parent === folder) return path.resolve(workingFolder);
    folder = parent;
  }
}

/** Replaces a folder path in text, leaving longer names that merely start with it alone. */
export function replaceFolder(text: string, from: string, to: string): { text: string; count: number } {
  const escape = (part: string): string => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const drive = /^([A-Za-z]):\\/.exec(from)?.[1];
  // Claude also writes `C:\code\app` as `C:/code/app`, as `/c/code/app` in Git's shell and with double strokes in JSON.
  const strokes = (part: string): string => (drive ? part.split('\\').map(escape).join('(?:\\\\{1,2}|/)') : escape(part));
  const folder = drive ? `(?:${drive}:|/${drive}(?=/))${strokes(from.slice(2))}` : escape(from);
  // From `/code/app` to `/code/app (2)`, a text that has the new name already keeps it.
  const isLonger = to.length > from.length && (drive ? to.toLowerCase().startsWith(from.toLowerCase()) : to.startsWith(from));
  const isNew = isLonger ? `(?!${strokes(to.slice(from.length))}(?![\\w-]|\\.\\w))` : '';
  // `/code/app` must not match inside `/code/app-api`, `/code/app.bak` or `/old/code/app`.
  const pattern = new RegExp(`(?<![\\w.-])${folder}${isNew}(?![\\w-]|\\.\\w)`, drive ? 'gi' : 'g');
  let count = 0;
  const replaced = text.replace(pattern, (found) => {
    count++;
    if (!drive) return to;
    if (found.startsWith('/')) return to.replace(/^([A-Za-z]):/, (_, letter: string) => `/${letter.toLowerCase()}`).replaceAll('\\', '/');
    const stroke = /[\\/]+/.exec(found)?.[0] ?? '\\';
    return to.replaceAll('\\', () => stroke);
  });
  return { text: replaced, count };
}
