import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, session, shell, utilityProcess, type OpenDialogOptions, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { allowed, findLocations } from '../core/paths.ts';
import type { Answer, Host } from '../shared/api.ts';
import { isSecret } from '../shared/secrets.ts';
import { announce, serve } from './files.ts';
import { DOWNLOADS, findUpdate, readStored, store } from './update.ts';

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
  leaving = false;
  if (!window) return openWindow();
  if (window.isMinimized()) window.restore();
  window.focus();
});

/* The service process, restarted if it ever stops. */

let service: UtilityProcess | null = null;
let count = 0;
const waiting = new Map<number, { method: string; resolve: (answer: Answer) => void }>();
/** Requests that change files. Sienna stays alive for them, also after its window is closed. */
const CHANGES = new Set(['carry', 'remove', 'restore', 'undo', 'forget', 'backup', 'exportConversation']);
const changing = (): boolean => [...waiting.values()].some((one) => CHANGES.has(one.method));
let leaving = false;

function startService(): UtilityProcess {
  const child = utilityProcess.fork(path.join(HERE, 'service.cjs'), [app.getPath('userData'), app.getVersion()], { serviceName: 'Sienna files' });
  child.on('message', (message: ({ id: number } & Answer) | { event: string; value: unknown }) => {
    if ('event' in message) return void window?.webContents.send(`event:${message.event}`, message.value);
    waiting.get(message.id)?.resolve(message);
    waiting.delete(message.id);
    if (leaving && !changing()) app.quit();
  });
  child.on('exit', () => {
    service = null;
    for (const { resolve } of waiting.values()) resolve({ ok: false, error: 'Sienna’s file process stopped. Try again.' });
    waiting.clear();
    if (leaving) app.quit();
  });
  return child;
}

const ask = (method: string, args: unknown[]): Promise<Answer> =>
  new Promise((resolve) => {
    service ??= startService();
    const id = ++count;
    waiting.set(id, { method, resolve });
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
    const { checkForUpdates, quiet } = await readStored();
    return { version: app.getVersion(), platform: process.platform as 'linux', dataFolder: app.getPath('userData'), preferences: { checkForUpdates, quiet } };
  },
  async setPreferences(change) {
    const next: { checkForUpdates?: boolean; quiet?: string[] } = {};
    if (typeof change.checkForUpdates === 'boolean') next.checkForUpdates = change.checkForUpdates;
    if (Array.isArray(change.quiet)) next.quiet = change.quiet.map(String);
    const { checkForUpdates, quiet } = await store(next);
    return { checkForUpdates, quiet };
  },
  update: findUpdate,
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
    if (to) await fsp.cp(real, to, { recursive: true, verbatimSymlinks: true, filter: (one) => !isSecret(one) });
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

ipcMain.handle('service', (event, method: string, args: unknown[]) => (fromOurPage(event) ? ask(method, args) : { ok: false, error: 'Refused' }));
ipcMain.handle('host', async (event, method: string, args: unknown[]): Promise<Answer> => {
  if (!fromOurPage(event) || !Object.hasOwn(host, method)) return { ok: false, error: 'Refused' };
  try {
    return { ok: true, value: await (host[method as keyof Host] as (...args: unknown[]) => Promise<unknown>)(...args) };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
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

function openWindow(): void {
  const { maximized, ...place } = lastPlace();
  const mac = process.platform === 'darwin';
  const icon = path.join(HERE, '..', 'ui', 'icon.png');
  // Electron 45 crashes when it draws window buttons without a screen, which is how the tests run.
  const buttons = app.commandLine.getSwitchValue('ozone-platform') === 'headless' ? {} : { titleBarOverlay: { color: GROUND, symbolColor: '#A7AFB6', height: 56 } };
  window = new BrowserWindow({
    ...place, minWidth: 900, minHeight: 620, show: false, backgroundColor: GROUND, title: 'Sienna',
    ...(process.platform === 'linux' && fs.existsSync(icon) ? { icon } : {}),
    titleBarStyle: 'hidden', ...(mac ? { trafficLightPosition: { x: 20, y: 20 } } : buttons),
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true, spellcheck: false },
  });
  if (maximized) window.maximize();
  window.once('ready-to-show', () => window?.show());
  window.on('close', () => {
    if (window) fs.writeFileSync(placeFile(), JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() }));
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
  app.on('activate', () => {
    leaving = false;
    if (!window) openWindow();
  });
});
app.on('before-quit', (event) => {
  if (!changing()) return;
  event.preventDefault();
  leaving = true;
  window?.close();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
