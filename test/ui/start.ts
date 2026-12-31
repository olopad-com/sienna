/** Starts a packaged Sienna, the file people download, and reaches its window. */
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

export interface Started {
  browser: Browser;
  page: Page;
  /** When its process is gone: how it ended. */
  ended: Promise<string>;
  stop: () => Promise<void>;
}

/** Where a Sienna on these files listens. Windows programs often say nothing, but Chromium also writes it down. */
export async function listensAt(data: string): Promise<string | undefined> {
  const [port, where] = (await fsp.readFile(path.join(data, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n');
  return port && where ? `ws://127.0.0.1:${port}${where}` : undefined;
}

export async function reach(address: string): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.connectOverCDP(address);
  const page = browser.contexts()[0]!.pages()[0] ?? (await browser.contexts()[0]!.waitForEvent('page'));
  page.setDefaultTimeout(30_000);
  return { browser, page };
}

export async function start(binary: string, data: string, env: Record<string, string | undefined>, more: string[] = []): Promise<Started> {
  // Set by VS Code's terminal, and it would turn Electron into plain Node.
  const { ELECTRON_RUN_AS_NODE: _, ...inherited } = process.env;
  await fsp.rm(path.join(data, 'DevToolsActivePort'), { force: true });
  const child = spawn(binary, ['--remote-debugging-port=0', ...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=2600,1500'] : []), ...more], { env: { ...inherited, ...env, SIENNA_DATA: data }, detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  let over = '';
  child.stderr.on('data', (chunk: Buffer) => (said += chunk.toString()));
  child.once('error', (error) => (over = error.message)); // No such file, or not allowed to start it.
  // By a signal when macOS doesn't accept the signature.
  const ended = new Promise<string>((resolve) => child.once('exit', (code, signal) => resolve((over = `it ended with ${signal ?? code}`))));
  const stop = async (): Promise<void> => {
    if (!child.pid || over) return;
    process.kill(process.platform === 'win32' ? child.pid : -child.pid);
    await ended;
  };
  const started = Date.now();
  let address: string | undefined;
  while (!(address = /DevTools listening on (ws:\S+)/.exec(said)?.[1] ?? (await listensAt(data)))) {
    // The first start is the slowest: the system looks through everything in a program it doesn't know.
    if (over || Date.now() - started > 120_000) {
      await stop();
      throw new Error(`It did not start: ${over || 'nothing for two minutes'}. ${said.slice(0, 1500)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { ...(await reach(address)), ended, stop };
}
