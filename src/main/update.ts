/**
 * Keeps Sienna up to date from its releases on GitHub: looks at the start and once a day, downloads what is newer, and puts it in place when
 * Sienna quits. This is the only thing the app uses the internet for.
 */
import { app } from 'electron';
import { AppImageUpdater, BaseUpdater, NsisUpdater } from 'electron-updater';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Update } from '../shared/api.ts';

export const DOWNLOADS = 'https://github.com/olopad-com/sienna/releases/latest';
const HOUR = 3_600_000;

/**
 * Whether this copy can replace itself. Installed on Windows it can, and so can an AppImage in a folder that may be written to. The one-file
 * Windows program can't, as it runs from a temporary folder; a .deb belongs to the system; and macOS wants a certificate for it.
 */
function replacesItself(): boolean {
  if (process.platform === 'win32') return !process.env.PORTABLE_EXECUTABLE_DIR;
  const { APPIMAGE, APPDIR } = process.env;
  if (process.platform !== 'linux' || !APPIMAGE || !APPDIR) return false;
  try {
    // Every program started from an AppImage inherits both. The file of another one must never be touched.
    if (!process.execPath.startsWith(fs.realpathSync(APPDIR) + path.sep)) return false;
    fs.accessSync(path.dirname(APPIMAGE), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The library deletes the old program first, and a full disk would then leave none. Here the new one is complete before it takes the place. */
class AppImage extends AppImageUpdater {
  protected override doInstall({ isForceRunAfter }: Parameters<AppImageUpdater['doInstall']>[0]): boolean {
    const old = process.env.APPIMAGE as string;
    const file = this.installerPath as string;
    // Whoever gave it a name without a version keeps that name.
    const target = path.join(path.dirname(old), /\d+\.\d+\.\d+/.test(path.basename(old)) ? path.basename(file) : path.basename(old));
    const next = `${target}.part`;
    let there = old;
    try {
      fs.copyFileSync(file, next);
      fs.chmodSync(next, 0o755);
      fs.renameSync(next, target);
      there = target;
      if (target !== old) fs.rmSync(old, { force: true });
      fs.rmSync(file, { force: true });
      return true;
    } catch (error) {
      if (fs.existsSync(next)) fs.rmSync(next);
      throw error;
    } finally {
      // Also when it went wrong, for example because the disk is full: then it is the old one, and better that than none.
      // With what it was started with: some systems need --no-sandbox, or are told which display to use.
      if (isForceRunAfter) spawn(there, process.argv.slice(1), { detached: true, stdio: 'ignore' }).unref();
    }
  }
}

/** Only looks. The person gets the new version from the page. */
class Look extends BaseUpdater {
  constructor() {
    super();
  }
  protected override doDownloadUpdate(): Promise<never> {
    return Promise.reject(new Error('This copy does not replace itself.'));
  }
  protected override doInstall(): boolean {
    return false;
  }
}

/** What the updater did, for when something goes wrong. The last few starts are enough. */
function log(level: string, message: unknown): void {
  const file = path.join(app.getPath('userData'), 'updates.log');
  try {
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 200_000) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${message instanceof Error ? (message.stack ?? message.message) : String(message)}\n`);
  } catch {
    // Not worth stopping for.
  }
}

const itself = app.isPackaged && replacesItself();
const updater = !itself ? new Look() : process.platform === 'win32' ? new NsisUpdater() : new AppImage();
updater.logger = { info: (message) => log('info', message), warn: (message) => log('warn', message), error: (message) => log('error', message) };
updater.autoDownload = itself;
updater.autoInstallOnAppQuit = false; // `install` below does it, because only main.ts knows whether to come back.
updater.disableWebInstaller = true;
updater.on('error', (error) => log('error', error));
updater.on('download-progress', ({ percent }) => set({ percent: Math.floor(percent) }));
// The library makes up a number for each computer and sends it along, for releases that go to a part of the people first. Sienna tells nobody apart.
Object.assign(updater, { stagingUserIdPromise: { value: Promise.resolve('none') } });

let now: Update = { itself, state: 'idle' };
let wanted = true;
let looked = 0;
let tell: (update: Update) => void = () => undefined;

function set(change: Partial<Update>): void {
  const next = { ...now, ...change };
  if (JSON.stringify(next) === JSON.stringify(now)) return;
  now = next;
  tell(now);
}

export const update = (): Update => now;

export async function look(): Promise<void> {
  if (now.state === 'looking' || now.state === 'loading' || now.state === 'ready') return;
  looked = Date.now();
  set({ state: 'looking', version: undefined, percent: undefined });
  try {
    const found = await updater.checkForUpdates();
    if (!found) throw new Error('This copy was not packaged.');
    if (!found.isUpdateAvailable) return set({ state: 'latest' });
    const { version } = found.updateInfo;
    if (!itself) return set({ state: 'newer', version });
    set({ state: 'loading', version, percent: 0 });
    await found.downloadPromise;
    set({ state: 'ready' });
  } catch {
    set({ state: 'failed' }); // Why is in the log.
  }
}

/** Whether the person wants Sienna to do all this by itself. */
export function want(value: boolean): void {
  if (value && !wanted) void look();
  wanted = value;
}

export function keepUpToDate(first: boolean, listener: typeof tell): void {
  wanted = first;
  tell = listener;
  if (!app.isPackaged) return;
  const due = (): void => {
    const again = now.state === 'failed' || ((now.state === 'latest' || now.state === 'idle') && Date.now() - looked > 24 * HOUR);
    if (wanted && again) void look();
  };
  setTimeout(due, 4000); // The window comes first.
  setInterval(due, HOUR);
}

/** Puts a downloaded version in place, as the last thing before the end. `again` starts it, too. */
export function install(again: boolean): void {
  if (now.state !== 'ready' || !(again || wanted)) return;
  if (again) app.releaseSingleInstanceLock(); // Or the new one would think that Sienna is running, and leave.
  updater.install(!again, again);
}
