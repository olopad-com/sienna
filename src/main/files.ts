/**
 * `sienna://app/…` is the interface itself. `sienna://file/?path=…` shows a
 * picture, video, sound or PDF from Claude Code's folders, and nothing from anywhere else.
 */
import { net, protocol } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { allowed, isInside } from '../core/paths.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.pdf': 'application/pdf',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac',
};
const APP_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "connect-src 'self' sienna:", "worker-src 'self'", "img-src 'self' sienna: data: blob:", 'media-src sienna:', 'frame-src sienna:', "base-uri 'none'", "form-action 'none'",
].join('; ');
// A picture never gets to run a script or load something, not even when opened on its own.
const FILE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; plugin-types application/pdf";

export const announce = (): void =>
  protocol.registerSchemesAsPrivileged([{ scheme: 'sienna', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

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
    if (!file || !type || (url.host === 'file' && !/^(image|video|audio|application\/pdf)/.test(type))) return none;
    if (url.host === 'file') return stream(file, type, request).catch(() => none);
    const response = await net.fetch(pathToFileURL(file).href).catch(() => null);
    if (!response?.ok) return none;
    return new Response(response.body, {
      headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'content-security-policy': APP_POLICY },
    });
  });
}

/** A file, or the stretch of it that was asked for: without that, a video can't be wound forward. */
async function stream(file: string, type: string, request: Request): Promise<Response> {
  const { size } = await fsp.stat(file);
  const asked = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  const [first, last] = [asked?.[1] ?? '', asked?.[2] ?? ''];
  const start = first ? Number(first) : last ? Math.max(0, size - Number(last)) : 0;
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'content-security-policy': FILE_POLICY, 'access-control-allow-origin': 'sienna://app' };
  if (asked && start > end) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
  const body = size ? (Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream) : null;
  return new Response(body, { status: asked ? 206 : 200, headers: { ...headers, 'content-length': String(size ? end - start + 1 : 0), ...(asked ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) } });
}
