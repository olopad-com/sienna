import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, session, shell, utilityProcess, type OpenDialogOptions, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { copies } from '../core/files.ts';
import { inWords } from '../core/in-words.ts';
import { allowed, findLocations } from '../core/paths.ts';
import type { Outcome } from '../core/types.ts';
import type { Answer, Ended, Host } from '../shared/api.ts';
import { isSecret } from '../shared/secrets.ts';
import { announce, serve } from './files.ts';
import { changePreferences, readPreferences } from './preferences.ts';
import { DOWNLOADS, install, keepUpToDate, look, update, want } from './update.ts';

const HERE = __dirname;
const GROUND = '#0B0D10';
const locations = findLocations();
const roots = [locations.configDir, locations.projectsDir, ...locations.tempRoots];
let window: BrowserWindow | null = null;

announce();
app.setName('Sienna');
if (process.env.SIENNA_DATA) app.setPath('userData', process.env.SIENNA_DATA);
if (!app.requestSingleInstanceLock()) app.exit();
app.on('second-instance', () => {
  leaving = '';
  if (!window) return openWindow();
  if (window.isMinimized()) window.restore();
  window.focus();
});

/* The service process, restarted if it ever stops. */

let service: UtilityProcess | null = null;
let count = 0;
interface Waiting { method: string; /** The page that asked. */ page: number; resolve: (answer: Answer) => void }
const waiting = new Map<number, Waiting>();
/** Requests that change files. Sienna stays alive for them, also after its window is closed. */
const CHANGES = new Set(['carry', 'remove', 'restore', 'undo', 'forget', 'backup', 'exportConversation']);
const changes = (): Waiting[] => [...waiting.values()].filter((one) => CHANGES.has(one.method));
/** To be quit as soon as the window is closed and nothing is being changed any more. With `restart` it comes back as the new version. */
let leaving: '' | 'quit' | 'restart' = '';
const heard = ({ page }: Waiting): boolean => window?.webContents.id === page;

/** How changes ended that nobody was there to hear of. Kept on disk for the next start. */
const endedFile = (): string => path.join(app.getPath('userData'), 'ended.json');
const ended = (): Ended[] => {
  try {
    return JSON.parse(fs.readFileSync(endedFile(), 'utf8')) as Ended[];
  } catch {
    return [];
  }
};

function end(id: number, answer: Answer): void {
  const one = waiting.get(id);
  waiting.delete(id);
  if (!one) return;
  one.resolve(answer);
  if (!CHANGES.has(one.method) || heard(one)) return;
  try {
    fs.writeFileSync(endedFile(), JSON.stringify([...ended(), { method: one.method, answer } satisfies Ended]));
  } catch {
    // The change itself is listed under Changes all the same.
  }
  window?.webContents.send('event:ended', null);
}

function startService(): UtilityProcess {
  const child = utilityProcess.fork(path.join(HERE, 'service.cjs'), [app.getPath('userData'), app.getVersion()], { serviceName: 'Sienna files' });
  child.on('message', (message: ({ id: number } & Answer) | { event: string; value: unknown }) => {
    if ('event' in message) return void window?.webContents.send(`event:${message.event}`, message.value);
    end(message.id, message);
    if (leaving && !window && !changes().length) app.quit();
  });
  child.on('exit', () => {
    service = null;
    for (const id of waiting.keys()) end(id, { ok: false, error: 'Sienna’s file process stopped. Try again.' });
    if (leaving && !window) app.quit();
  });
  return child;
}

const ask = (page: number, method: string, args: unknown[]): Promise<Answer> =>
  new Promise((resolve) => {
    service ??= startService();
    const id = ++count;
    waiting.set(id, { method, page, resolve });
    service.postMessage({ id, method, args });
  });

/* What the desktop does for the interface. */

const choose = async (options: OpenDialogOptions): Promise<string | null> => {
  const { canceled, filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  return canceled ? null : (filePaths[0] ?? null);
};
const FILTERS = { backup: [{ name: 'Sienna backup', extensions: ['sienna'] }], markdown: [{ name: 'Markdown', extensions: ['md'] }], any: [] };
/** Kinds that are looked at. Anything that some system would run instead stays out, scripts above all. */
const OPENS = /\.(html?|svg|png|jpe?g|gif|webp|avif|bmp|pdf|mp4|m4v|mov|webm|ogv|avi|mkv|wmv|mp3|wav|ogg|oga|opus|m4a|aac|flac|txt|log|md|csv|tsv|json|xml|docx|xlsx|pptx|odt|ods|odp)$/i;
/** Backups and exports the person saved in this run, so that "Show" works for them. */
const saved = new Set<string>();

/** Windows can't name the Documents folder when it is on a drive that is gone, and says so by throwing. */
const documents = (): string => {
  try {
    return app.getPath('documents');
  } catch {
    return os.homedir();
  }
};

const host: Host = {
  async info() {
    return { version: app.getVersion(), platform: process.platform as 'linux', dataFolder: app.getPath('userData'), preferences: await readPreferences() };
  },
  async setPreferences(change) {
    const next: { checkForUpdates?: boolean; quiet?: string[] } = {};
    if (typeof change.checkForUpdates === 'boolean') next.checkForUpdates = change.checkForUpdates;
    if (Array.isArray(change.quiet)) next.quiet = change.quiet.map(String);
    const preferences = await changePreferences(next);
    want(preferences.checkForUpdates);
    return preferences;
  },
  async earlier() {
    const all = ended();
    if (all.length) fs.rmSync(endedFile(), { force: true });
    for (const { answer } of all) if (answer.ok && (answer.value as Outcome | null)?.file) saved.add((answer.value as Outcome).file as string);
    return { running: changes().some((one) => !heard(one)), ended: all };
  },
  async close(sure) {
    if (sure) window?.close();
    else {
      asked = false;
      leaving = '';
    }
  },
  async update() {
    return update();
  },
  async lookForUpdate() {
    void look();
  },
  async restart() {
    leaving = 'restart';
    app.quit();
  },
  chooseFolder: (title, start) => choose({ title, buttonLabel: 'Choose this folder', ...(start && fs.existsSync(start) ? { defaultPath: start } : {}), properties: ['openDirectory', 'createDirectory'] }),
  chooseBackup: () => choose({ title: 'Choose a backup', filters: FILTERS.backup, properties: ['openFile'] }),
  async saveAs(name, kind) {
    const options = { title: 'Save as', defaultPath: path.join(documents(), name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')), filters: FILTERS[kind] };
    const { canceled, filePath } = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options));
    if (canceled || !filePath) return null;
    const file = kind === 'backup' && !path.extname(filePath) ? `${filePath}.sienna` : filePath;
    saved.add(file);
    return file;
  },
  async saveCopy(file) {
    const real = allowed(file, roots);
    if (!real) throw new Error('That file is no longer there.');
    const to = await host.saveAs(path.basename(file), 'any');
    if (to) await fsp.cp(real, to, { recursive: true, verbatimSymlinks: true, filter: async (one, at) => !isSecret(one) && copies(one, at) });
    return to;
  },
  async show(file) {
    if (saved.has(file)) shell.showItemInFolder(file);
    else {
      const real = allowed(file, [...roots, app.getPath('userData')]);
      if (!real) throw new Error('That is no longer there.');
      shell.showItemInFolder(real);
    }
  },
  async openFolder(folder) {
    // Only ever a folder: opening a file could run it, and so could a macOS application.
    if (!path.isAbsolute(folder) || !(await fsp.stat(folder).then((stat) => stat.isDirectory(), () => false))) throw new Error(`${folder} is no longer there.`);
    if (process.platform === 'darwin' && path.extname(folder)) return shell.showItemInFolder(folder);
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  },
  async openFile(file) {
    const real = allowed(file, roots);
    if (!real) throw new Error('That file is no longer there.');
    if (!OPENS.test(real)) throw new Error('Sienna doesn’t open this kind of file, because it could run. Save a copy instead.');
    const error = await shell.openPath(real);
    if (error) throw new Error(error);
  },
  async openLink(url) {
    const { protocol, href } = new URL(url === 'update' ? DOWNLOADS : url);
    if (protocol !== 'https:' && protocol !== 'http:') throw new Error('Sienna only opens web links.');
    await shell.openExternal(href);
  },
  async copy(text) {
    clipboard.writeText(text);
  },
};

const fromOurPage = (event: Electron.IpcMainInvokeEvent): boolean => event.senderFrame?.url.startsWith('sienna://app/') === true;

ipcMain.handle('service', (event, method: string, args: unknown[]) => (fromOurPage(event) ? ask(event.sender.id, method, args) : { ok: false, error: 'Refused' }));
ipcMain.handle('host', async (event, method: string, args: unknown[]): Promise<Answer> => {
  if (!fromOurPage(event) || !Object.hasOwn(host, method)) return { ok: false, error: 'Refused' };
  try {
    return { ok: true, value: await (host[method as keyof Host] as (...args: unknown[]) => Promise<unknown>)(...args) };
  } catch (error) {
    return { ok: false, error: inWords(error) };
  }
});

/* The window. */

const placeFile = (): string => path.join(app.getPath('userData'), 'window.json');

function lastPlace(): { width: number; height: number; x?: number; y?: number; maximized?: boolean } {
  try {
    const place = JSON.parse(fs.readFileSync(placeFile(), 'utf8')) as { width: number; height: number; x: number; y: number; maximized: boolean };
    const visible = screen.getAllDisplays().some(({ workArea: area }) => isOn(place, area));
    return visible ? place : { width: place.width, height: place.height, maximized: place.maximized };
  } catch {
    return { width: 1360, height: 860 };
  }
}
const isOn = (place: { x: number; y: number }, area: Electron.Rectangle): boolean =>
  place.x > area.x - 100 && place.y >= area.y - 10 && place.x < area.x + area.width - 200 && place.y < area.y + area.height - 100;

/** Whether the person was told that Sienna isn't finished. Closing the window again then closes it, also when the page doesn't answer. */
let asked = false;

function openWindow(): void {
  asked = false;
  const { maximized, ...place } = lastPlace();
  const mac = process.platform === 'darwin';
  const icon = path.join(HERE, '..', 'ui', 'icon.png');
  // Electron 45 crashes when it draws window buttons without a screen, which is how the tests run.
  const buttons = app.commandLine.getSwitchValue('ozone-platform') === 'headless' ? {} : { titleBarOverlay: { color: GROUND, symbolColor: '#A7AFB6', height: 56 } };
  window = new BrowserWindow({
    ...place, minWidth: 900, minHeight: 620, show: false, backgroundColor: GROUND, title: 'Sienna',
    ...(process.platform === 'linux' ? { icon } : {}),
    titleBarStyle: 'hidden', ...(mac ? { trafficLightPosition: { x: 20, y: 20 } } : buttons),
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true, spellcheck: false },
  });
  if (maximized) window.maximize();
  window.once('ready-to-show', () => window?.show());
  window.on('close', (event) => {
    if (window && !asked && changes().length) {
      event.preventDefault();
      asked = true;
      if (window.isMinimized()) window.restore();
      window.focus();
      window.webContents.send('event:closing', null);
    } else if (window) fs.writeFileSync(placeFile(), JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() }));
  });
  window.on('closed', () => (window = null));
  const page = window.webContents;
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  page.on('will-navigate', (event) => event.preventDefault());
  page.on('will-attach-webview', (event) => event.preventDefault());
  page.on('before-input-event', (_event, { type, key, control, alt, shift, meta }) => {
    if (type === 'keyDown' && key === 'Escape' && !(control || alt || shift || meta)) page.send('event:escape', null);
  });
  void window.loadURL('sienna://app/');
}

const menu = (): Menu =>
  Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }, { role: 'fileMenu' as const }] : []),
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }])] },
    { role: 'windowMenu' },
  ]);

void app.whenReady().then(() => {
  serve(path.join(HERE, '..', 'ui'), roots);
  session.defaultSession.setPermissionRequestHandler((_page, _permission, answer) => answer(false));
  Menu.setApplicationMenu(menu());
  service = startService();
  openWindow();
  void readPreferences().then(({ checkForUpdates }) => keepUpToDate(checkForUpdates, (now) => window?.webContents.send('event:update', now)));
  app.on('activate', () => {
    leaving = '';
    if (!window) openWindow();
  });
});
app.on('before-quit', (event) => {
  if (!changes().length) return;
  event.preventDefault();
  leaving ||= 'quit';
  window?.close();
});
app.on('quit', (_event, code) => void (code === 0 && install(leaving === 'restart')));
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
