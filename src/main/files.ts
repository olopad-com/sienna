/**
 * `sienna://app/…` is the interface itself. `sienna://file/?path=…` shows an
 * image or a PDF from Claude Code's folders, and nothing from anywhere else.
 */
import { net, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isInside } from '../core/paths.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.pdf': 'application/pdf',
};
const APP_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "connect-src 'self'", "img-src 'self' sienna: data:", 'frame-src sienna:', "base-uri 'none'", "form-action 'none'",
].join('; ');
// A picture never gets to run a script or load something, not even when opened on its own.
const FILE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; plugin-types application/pdf";

export const announce = (): void =>
  protocol.registerSchemesAsPrivileged([{ scheme: 'sienna', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

/** The real path of a file inside one of Claude Code's folders, or null for anything else. */
export function allowed(file: string, roots: string[]): string | null {
  try {
    const real = fs.realpathSync(file);
    return roots.some((root) => fs.existsSync(root) && isInside(real, fs.realpathSync(root))) ? real : null;
  } catch {
    return null;
  }
}

export function serve(uiFolder: string, roots: string[]): void {
  protocol.handle('sienna', async (request) => {
    const url = new URL(request.url);
    const none = new Response('Not found', { status: 404 });
    let file: string | null = null;
    if (url.host === 'app') {
      file = path.join(uiFolder, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      if (!isInside(file, uiFolder)) return none;
    } else if (url.host === 'file') {
      file = allowed(url.searchParams.get('path') ?? '', roots);
    }
    const type = file && TYPES[path.extname(file).toLowerCase()];
    if (!file || !type || (url.host === 'file' && !/^(image|application\/pdf)/.test(type))) return none;
    const response = await net.fetch(pathToFileURL(file).href).catch(() => null);
    if (!response?.ok) return none;
    return new Response(response.body, {
      headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'content-security-policy': url.host === 'app' ? APP_POLICY : FILE_POLICY },
    });
  });
}
