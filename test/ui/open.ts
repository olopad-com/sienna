import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { makeSample, type Sample } from '../../scripts/sample-library.ts';

export interface Opened {
  app: ElectronApplication;
  page: Page;
  sample: Sample;
  root: string;
  /** What the page complained about. A clean run leaves it empty. */
  complaints: string[];
  /** Answers the next system dialog, which a test can't click. */
  answer: (path: string | null) => Promise<void>;
  /** Opens it again after it was closed, on the same files. */
  again: () => Promise<void>;
  close: () => Promise<void>;
}

// So that what has to be tidied up is, also when a run is stopped.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(1));

/** Opens the built app on an invented library, off screen unless SIENNA_SHOW is set. */
export async function open(options: { width?: number; height?: number; prepare?: (sample: Sample) => Promise<void>; binary?: string } = {}): Promise<Opened> {
  const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'sienna-ui-')));
  // The temp folder is often kept in memory: nothing may stay behind, also when a run fails half-way.
  const tidy = (): void => fs.rmSync(root, { recursive: true, force: true });
  process.once('exit', tidy);
  const sample = await makeSample(path.join(root, 'sample'));
  await options.prepare?.(sample);
  const data = path.join(root, 'app-data');
  await fsp.mkdir(data, { recursive: true });
  // A system makes no window larger than its screen. SIENNA_SCREEN=1024x720 has the same effect, to try what a small one shows.
  const [wide = Infinity, high = Infinity] = process.env.SIENNA_SCREEN?.split('x').map(Number) ?? [];
  await fsp.writeFile(path.join(data, 'window.json'), JSON.stringify({ width: Math.min(options.width ?? 1440, wide), height: Math.min(options.height ?? 900, high) }));
  const hidden = process.platform === 'linux' && !process.env.SIENNA_SHOW ? ['--ozone-platform=headless', '--ozone-override-screen-size=2600,1500'] : [];
  // Set by VS Code's terminal, and it would turn Electron into plain Node.
  const { ELECTRON_RUN_AS_NODE: _, ...inherited } = process.env as Record<string, string>;
  const complaints: string[] = [];
  const launch = async (): Promise<Pick<Opened, 'app' | 'page'>> => {
    const app = await _electron.launch({
      ...(options.binary ? { executablePath: options.binary } : {}), args: [...(options.binary ? [] : [process.env.SIENNA_APP ?? '.']), ...hidden], env: { ...inherited, ...sample.env, SIENNA_DATA: data, TZ: 'Europe/Rome' },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15_000); // A slow computer is no fault. What never happens still fails.
    page.on('console', (message) => ['error', 'warning'].includes(message.type()) && complaints.push(message.text()));
    page.on('pageerror', (error) => complaints.push(error.message));
    await page.waitForSelector('section [data-row], main h1');
    return { app, page };
  };
  const opened: Opened = {
    ...(await launch()), sample, root, complaints,
    answer: (file) => opened.app.evaluate(({ dialog }, answer) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: answer === null, filePaths: answer === null ? [] : [answer] });
      dialog.showSaveDialog = () => Promise.resolve({ canceled: answer === null, filePath: answer ?? '' });
    }, file),
    again: async () => void Object.assign(opened, await launch()),
    close: async () => {
      // Without its window, it asks nothing.
      await opened.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((one) => one.destroy())).catch(() => undefined);
      await opened.app.close().catch(() => undefined); // It may have closed itself.
      await fsp.rm(root, { recursive: true, force: true });
      process.off('exit', tidy);
    },
  };
  return opened;
}
